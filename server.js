const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const MAX_PLAYERS = 3;
const PASS_KEYS = ['Space', 'Enter', 'A', 'J', 'K', 'L'];
const GAME_TIME = 30;
const HOLD_STAGES = [
  { threshold: 24, limit: 3.0 },
  { threshold: 18, limit: 2.5 },
  { threshold: 12, limit: 2.0 },
  { threshold: 6, limit: 1.5 },
  { threshold: 0, limit: 1.2 }
];

const room = {
  players: [],
  hostId: null,
};

const game = {
  active: false,
  holderIndex: null,
  currentKey: null,
  passDisabled: false,
  explosionReason: '',
  overallTime: GAME_TIME,
  holdStart: null,
  intervalId: null,
  lastPassTime: null,
  winnerId: null,
};

function getHoldLimit(remainingTime) {
  const stage = HOLD_STAGES.find((item) => remainingTime > item.threshold);
  return stage ? stage.limit : 0.4;
}

function getBanChance(remainingTime) {
  const progress = (GAME_TIME - remainingTime) / GAME_TIME;
  return Math.min(0.4, 0.08 + progress * 0.32);
}

function chooseKey(previousKey) {
  const choices = PASS_KEYS.filter((key) => key !== previousKey);
  return choices[Math.floor(Math.random() * choices.length)];
}

function resetGameState() {
  if (game.intervalId) {
    clearInterval(game.intervalId);
    game.intervalId = null;
  }

  game.active = false;
  game.holderIndex = null;
  game.currentKey = null;
  game.passDisabled = false;
  game.explosionReason = '';
  game.overallTime = GAME_TIME;
  game.holdStart = null;
  game.lastPassTime = null;
  game.winnerId = null;
}

function broadcastRoom() {
  io.emit('roomUpdate', {
    players: room.players,
    hostId: room.hostId,
    canStart: room.players.length === MAX_PLAYERS && !game.active,
  });
}

function broadcastGameState() {
  const holder = room.players[game.holderIndex] || null;
  io.emit('gameState', {
    active: game.active,
    holderId: holder ? holder.id : null,
    holderName: holder ? holder.name : null,
    currentKey: game.currentKey,
    passDisabled: game.passDisabled,
    overallTime: Number(game.overallTime.toFixed(1)),
    holdLimit: Number(getHoldLimit(game.overallTime).toFixed(1)),
    explosionReason: game.explosionReason,
  });
}

function broadcastGameOver(loserId, reason) {
  const survivors = room.players.filter((player) => player.id !== loserId).map((player) => player.name);
  const loser = room.players.find((player) => player.id === loserId);
  const winners = survivors.length > 0 ? survivors.join(' と ') : 'なし';

  io.emit('gameOver', {
    loserId,
    loserName: loser ? loser.name : 'プレイヤー',
    reason,
    winners,
  });
}

function getNextHolderIndex() {
  return (game.holderIndex + 1) % room.players.length;
}

function startGame() {
  if (room.players.length !== MAX_PLAYERS) return;
  resetGameState();
  game.active = true;
  game.holderIndex = Math.floor(Math.random() * room.players.length);
  game.currentKey = chooseKey();
  game.passDisabled = Math.random() < getBanChance(GAME_TIME);
  game.lastPassTime = Date.now();
  game.holdStart = Date.now();
  game.overallTime = GAME_TIME;

  broadcastRoom();
  broadcastGameState();

  game.intervalId = setInterval(() => {
    const now = Date.now();
    const elapsed = (now - game.lastPassTime) / 1000;
    game.overallTime = Math.max(0, GAME_TIME - (now - game.holdStart) / 1000 - ((game.lastPassTime - game.holdStart) / 1000));
    game.overallTime = Math.max(0, GAME_TIME - (now - game.holdStart) / 1000);

    if (!game.active) {
      clearInterval(game.intervalId);
      game.intervalId = null;
      return;
    }

    if (game.overallTime <= 0) {
      game.active = false;
      game.explosionReason = '制限時間切れ';
      broadcastGameState();
      broadcastGameOver(room.players[game.holderIndex].id, '制限時間終了時に爆弾を持っていた');
      resetGameState();
      broadcastRoom();
      return;
    }

    const holdLimit = getHoldLimit(game.overallTime);
    if (elapsed >= holdLimit) {
      game.active = false;
      game.explosionReason = '保持時間超過';
      broadcastGameState();
      broadcastGameOver(room.players[game.holderIndex].id, '保持時間を超えた');
      resetGameState();
      broadcastRoom();
      return;
    }

    if (Math.random() < 0.001 + (1 - game.overallTime / GAME_TIME) * 0.004) {
      game.passDisabled = Math.random() < getBanChance(game.overallTime);
    }

    broadcastGameState();
  }, 100);
}

function handlePassAttempt(socket, key) {
  if (!game.active) return;
  const playerIndex = room.players.findIndex((player) => player.id === socket.id);
  if (playerIndex !== game.holderIndex) return;

  if (game.passDisabled) {
    game.active = false;
    game.explosionReason = 'フェイントに引っかかった';
    broadcastGameState();
    broadcastGameOver(socket.id, 'PASS禁止時にキーを押した');
    resetGameState();
    broadcastRoom();
    return;
  }

  if (key !== game.currentKey) return;

  game.holderIndex = getNextHolderIndex();
  game.currentKey = chooseKey(game.currentKey);
  game.passDisabled = Math.random() < getBanChance(game.overallTime);
  game.lastPassTime = Date.now();
  game.holdStart = Date.now();
  game.explosionReason = '';

  broadcastGameState();
  io.emit('passSuccess', {
    from: socket.id,
    to: room.players[game.holderIndex].id,
    key,
  });
}

io.on('connection', (socket) => {
  if (room.players.length >= MAX_PLAYERS) {
    socket.emit('roomFull');
    socket.disconnect(true);
    return;
  }

  const player = {
    id: socket.id,
    name: `Player ${room.players.length + 1}`,
  };

  room.players.push(player);
  if (!room.hostId) {
    room.hostId = socket.id;
  }

  broadcastRoom();

  socket.on('startGame', () => {
    if (socket.id !== room.hostId) return;
    if (game.active) return;
    if (room.players.length !== MAX_PLAYERS) return;
    startGame();
  });

  socket.on('passAttempt', (key) => {
    handlePassAttempt(socket, key);
  });

  socket.on('disconnect', () => {
    const index = room.players.findIndex((player) => player.id === socket.id);
    if (index !== -1) {
      room.players.splice(index, 1);
    }
    if (room.hostId === socket.id) {
      room.hostId = room.players.length > 0 ? room.players[0].id : null;
    }
    if (game.active) {
      game.active = false;
      const remaining = room.players.length > 0 ? room.players[0].id : null;
      broadcastGameOver(socket.id, 'プレイヤーが離脱したためゲーム終了');
      resetGameState();
    }
    broadcastRoom();
  });
});

app.use(express.static('public'));

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Bomb Pass server running on http://localhost:${PORT}`);
});
