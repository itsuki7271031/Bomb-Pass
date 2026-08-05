const socket = io();

const playersList = document.getElementById('playersList');
const overallTimeEl = document.getElementById('overallTime');
const currentKeyEl = document.getElementById('currentKey');
const hintText = document.getElementById('hintText');
const startButton = document.getElementById('startButton');
const restartButton = document.getElementById('restartButton');
const resultPanel = document.getElementById('resultPanel');
const resultTitle = document.getElementById('resultTitle');
const resultMessage = document.getElementById('resultMessage');

let selfId = null;
let currentHolderId = null;
let isHost = false;
let gameActive = false;
let passDisabled = false;
let latestKey = null;
let players = [];

function formatName(name) {
  return name.replace('Player', 'プレイヤー');
}

function updatePlayers() {
  playersList.innerHTML = players.map((player) => {
    const activeClass = player.id === currentHolderId ? ' active' : '';
    const hostBadge = player.id === selfId && isHost ? '<span class="player-badge host">HOST</span>' : '';
    return `
      <div class="player-card${activeClass}" id="player-${player.id}">
        <div class="player-meta">
          <div class="player-name">${formatName(player.name)}</div>
          ${player.id === currentHolderId ? '<div class="player-badge bomb-badge">💣 BOMB</div>' : ''}
        </div>
        <div>${hostBadge}</div>
      </div>
    `;
  }).join('');
}

function setHint(message) {
  hintText.textContent = message;
}

function refreshControls() {
  const ready = players.length === 3;
  startButton.disabled = !ready || !isHost || gameActive;
  startButton.classList.toggle('hidden', !isHost);
  restartButton.classList.toggle('hidden', !(!gameActive && players.length === 3));
}

socket.on('connect', () => {
  selfId = socket.id;
});

socket.on('roomUpdate', (data) => {
  players = data.players;
  isHost = data.hostId === selfId;
  updatePlayers();
  refreshControls();

  if (!gameActive) {
    if (players.length < 3) {
      setHint(`${players.length}/3 人が参加中。ホストは ${data.hostId === selfId ? 'あなた' : '先に参加したプレイヤー'} です。`);
    } else {
      setHint(isHost ? '準備完了！スタートボタンを押してください。' : 'ホストがスタートするのを待っています。');
    }
  }
});

socket.on('gameState', (data) => {
  gameActive = data.active;
  currentHolderId = data.holderId;
  passDisabled = data.passDisabled;
  latestKey = data.currentKey;
  overallTimeEl.textContent = data.overallTime.toFixed(1);
  currentKeyEl.textContent = latestKey || '---';
  updatePlayers();
  refreshControls();

  if (!gameActive) {
    if (data.explosionReason) {
      setHint('ゲームが終了しました。結果を待っています。');
    }
    return;
  }

  if (passDisabled) {
    setHint('PASS禁止！このタイミングでキーを押すと爆発！');
    currentKeyEl.classList.add('warning-flash');
  } else {
    setHint('爆弾を持っているプレイヤーだけが指定キーを押してパス！');
    currentKeyEl.classList.remove('warning-flash');
  }

  if (data.overallTime <= 6) {
    overallTimeEl.classList.add('warning-flash');
  } else {
    overallTimeEl.classList.remove('warning-flash');
  }
});

socket.on('passSuccess', (data) => {
  const fromCard = document.getElementById(`player-${data.from}`);
  const toCard = document.getElementById(`player-${data.to}`);
  if (fromCard && toCard) {
    fromCard.classList.add('shake');
    toCard.classList.add('shake');
    setTimeout(() => {
      fromCard.classList.remove('shake');
      toCard.classList.remove('shake');
    }, 300);
  }
});

socket.on('gameOver', (data) => {
  gameActive = false;
  currentHolderId = null;
  refreshControls();
  resultPanel.classList.remove('hidden');
  resultTitle.textContent = data.loserId === selfId ? 'LOSE' : 'WIN';
  resultMessage.textContent = `${data.reason} - 敗者: ${formatName(data.loserName)}、勝者: ${data.winners}`;
  setHint('ゲーム終了！もう一度遊ぶにはホストが再スタートしてください。');
});

socket.on('roomFull', () => {
  setHint('部屋が満員です。後から参加してください。');
});

startButton.addEventListener('click', () => {
  socket.emit('startGame');
  resultPanel.classList.add('hidden');
});

restartButton.addEventListener('click', () => {
  if (isHost) {
    socket.emit('startGame');
    resultPanel.classList.add('hidden');
  }
});

window.addEventListener('keydown', (event) => {
  if (!gameActive || currentHolderId !== selfId) return;
  const keyMap = {
    Space: 'Space',
    Enter: 'Enter',
    KeyA: 'A',
    KeyJ: 'J',
    KeyK: 'K',
    KeyL: 'L',
  };
  const chosen = keyMap[event.code];
  if (!chosen) return;
  event.preventDefault();
  socket.emit('passAttempt', chosen);
});
