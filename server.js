
"use strict";

// =============================================
// GAME ZONE – SERVER
// =============================================

const express = require("express");
const http = require("http");
const path = require("path");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  },
  pingInterval: 25000,
  pingTimeout: 60000
});

const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, "public")));

app.get("/health", (req, res) => {
  res.status(200).json({
    status: "ok",
    service: "game-zone"
  });
});

// =============================================
// KONFIGURACE HER
// =============================================

const GAMES = {
  reaction: { name: "Rychlý prst", min: 2 },
  quiz: { name: "Kvíz Battle", min: 2 },
  word: { name: "Hádej slovo", min: 2 },
  tictactoe: { name: "Piškvorky", min: 2 },
  rps: { name: "Kámen, nůžky, papír", min: 2 },
  number: { name: "Hádej číslo", min: 2 },
  dice: { name: "Kostková bitva", min: 3 },
  chain: { name: "Slovní řetěz", min: 3 },
  vote: { name: "Hlasovací souboj", min: 3 },
  truth: { name: "Pravda nebo lež", min: 3 },
  category: { name: "Slovní výzva", min: 3 }
};

const rooms = new Map();

// =============================================
// POMOCNÉ FUNKCE
// =============================================

function randomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

  let code;

  do {
    code = "";

    for (let i = 0; i < 6; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
  } while (rooms.has(code));

  return code;
}

function cleanName(value) {
  if (typeof value !== "string") return null;

  const name = value.trim().slice(0, 20);

  return name.length >= 1 ? name : null;
}

function getRoom(socket) {
  const code = socket.data.roomCode;

  if (!code) return null;

  return rooms.get(code) || null;
}

function getPlayer(room, socketId) {
  return room.players.find(player => player.id === socketId);
}

function isHost(room, socket) {
  return room.host === socket.id;
}

function sendError(socket, message) {
  socket.emit("error-message", message);
}

function minimumPlayers(game) {
  return GAMES[game]?.min || 2;
}

// =============================================
// VYTVOŘENÍ VEŘEJNÉHO STAVU
// =============================================

function publicState(room) {
  return {
    code: room.code,
    host: room.host,
    phase: room.phase,
    game: room.game,
    round: room.round,
    message: room.message,

    players: room.players.map(player => ({
      id: player.id,
      name: player.name,
      score: player.score
    })),

    gameData: room.gameData
  };
}

function broadcastState(room) {
  io.to(room.code).emit("state", publicState(room));
}

// =============================================
// SPRÁVA MÍSTNOSTÍ
// =============================================

function createRoom(socket, name) {
  const code = randomCode();

  const room = {
    code,
    host: socket.id,

    players: [{
      id: socket.id,
      name,
      score: 0
    }],

    phase: "lobby",
    game: null,
    gameData: {},
    round: 0,

    message: "Čekáme na další hráče.",

    timers: []
  };

  rooms.set(code, room);

  socket.join(code);
  socket.data.roomCode = code;

  socket.emit("room-created", code);

  broadcastState(room);

  console.log(`Místnost ${code} vytvořena.`);
}

function joinRoom(socket, name, code) {
  const room = rooms.get(code);

  if (!room) {
    return sendError(socket, "Místnost neexistuje.");
  }

  if (room.phase !== "lobby") {
    return sendError(socket, "Hra už byla spuštěna.");
  }

  if (room.players.length >= 20) {
    return sendError(socket, "Místnost je plná.");
  }

  if (room.players.some(p => p.id === socket.id)) {
    return sendError(socket, "Už jsi v této místnosti.");
  }

  room.players.push({
    id: socket.id,
    name,
    score: 0
  });

  socket.join(code);
  socket.data.roomCode = code;

  socket.emit("room-joined", code);

  room.message = `${name} se připojil do místnosti.`;

  broadcastState(room);

  console.log(`${name} se připojil do ${code}.`);
}

function removePlayer(socket) {
  const room = getRoom(socket);

  if (!room) return;

  room.players = room.players.filter(
    player => player.id !== socket.id
  );

  if (room.players.length === 0) {
    room.timers.forEach(clearTimeout);
    rooms.delete(room.code);

    console.log(`Místnost ${room.code} odstraněna.`);
    return;
  }

  if (room.host === socket.id) {
    room.host = room.players[0].id;
  }

  if (room.phase !== "lobby") {
    room.phase = "lobby";
    room.game = null;
    room.gameData = {};
    room.round = 0;

    room.message = "Hráč se odpojil. Vraťte se do lobby.";
  } else {
    room.message = "Hráč opustil místnost.";
  }

  room.timers.forEach(clearTimeout);
  room.timers = [];

  socket.leave(room.code);
  delete socket.data.roomCode;

  broadcastState(room);
}

// =============================================
// VÝBĚR HRY
// =============================================

function selectGame(socket, game) {
  const room = getRoom(socket);

  if (!room) {
    return sendError(socket, "Nejsi v žádné místnosti.");
  }

  if (!isHost(room, socket)) {
    return sendError(socket, "Hru může vybrat pouze hostitel.");
  }

  if (room.phase !== "lobby") {
    return sendError(socket, "Hru lze změnit pouze v lobby.");
  }

  if (typeof game !== "string" || !GAMES[game]) {
    return sendError(socket, "Neplatná hra.");
  }

  room.game = game;

  room.message =
    `${GAMES[game].name} – vybráno. ` +
    `Potřebujete alespoň ${minimumPlayers(game)} hráče.`;

  broadcastState(room);

  console.log(`${game} vybrána v místnosti ${room.code}.`);
}

// =============================================
// NÁVRAT DO LOBBY
// =============================================

function backToLobby(socket) {
  const room = getRoom(socket);

  if (!room) {
    return sendError(socket, "Místnost neexistuje.");
  }

  if (!isHost(room, socket)) {
    return sendError(socket, "Pouze hostitel může ukončit hru.");
  }

  if (room.phase !== "result") {
    return sendError(socket, "Hra ještě neskončila.");
  }

  room.timers.forEach(clearTimeout);
  room.timers = [];

  room.phase = "lobby";
  room.gameData = {};
  room.round = 0;

  room.message = "Vyberte další hru!";

  broadcastState(room);
}

// =============================================
// SOCKET.IO UDÁLOSTI
// =============================================

io.on("connection", socket => {
  console.log("Připojen:", socket.id);

  socket.on("create-room", data => {
    const name = cleanName(data?.name);

    if (!name) {
      return sendError(socket, "Zadej platnou přezdívku.");
    }

    if (getRoom(socket)) {
      return sendError(socket, "Už jsi v místnosti.");
    }

    createRoom(socket, name);
  });

  socket.on("join-room", data => {
    const name = cleanName(data?.name);
    const code = String(data?.code || "")
      .trim()
      .toUpperCase();

    if (!name) {
      return sendError(socket, "Zadej platnou přezdívku.");
    }

    if (!/^[A-Z0-9]{6}$/.test(code)) {
      return sendError(socket, "Neplatný kód místnosti.");
    }

    if (getRoom(socket)) {
      return sendError(socket, "Už jsi v místnosti.");
    }

    joinRoom(socket, name, code);
  });

  socket.on("select-game", game => {
    selectGame(socket, game);
  });

  socket.on("start-game", () => {
    startGame(socket);
  });

  socket.on("back-to-lobby", () => {
    backToLobby(socket);
  });

  socket.on("game-action", data => {
    handleGameAction(socket, data);
  });

  socket.on("disconnect", () => {
    console.log("Odpojen:", socket.id);
    removePlayer(socket);
  });
});

// =============================================
// DRUHÁ POLOVINA BUDE POKRAČOVAT ZDE
// =============================================


// =============================================
// POMOCNÉ FUNKCE HER
// =============================================

function randomItem(array) {
  return array[Math.floor(Math.random() * array.length)];
}

function shuffle(array) {
  return [...array].sort(() => Math.random() - 0.5);
}

function schedule(room, callback, delay) {
  const timer = setTimeout(() => {
    room.timers = room.timers.filter(t => t !== timer);

    if (rooms.get(room.code) !== room) return;

    callback();
    broadcastState(room);
  }, delay);

  room.timers.push(timer);
}

function finishGame(room, message) {
  room.phase = "result";
  room.message = message;
  broadcastState(room);
}

function addScore(room, playerId, points = 1) {
  const player = getPlayer(room, playerId);

  if (player) {
    player.score += points;
  }
}

// =============================================
// OTÁZKY A SLOVA
// =============================================

const questions = [
  {
    q: "Kolik má člověk běžně prstů na obou rukou?",
    a: ["8", "10", "12", "15"],
    correct: 1
  },
  {
    q: "Jaká planeta je největší?",
    a: ["Mars", "Země", "Jupiter", "Venuše"],
    correct: 2
  },
  {
    q: "Kolik stran má trojúhelník?",
    a: ["2", "3", "4", "5"],
    correct: 1
  },
  {
    q: "Jaké je hlavní město České republiky?",
    a: ["Brno", "Ostrava", "Praha", "Plzeň"],
    correct: 2
  },
  {
    q: "Kolik minut má jedna hodina?",
    a: ["30", "45", "60", "90"],
    correct: 2
  },
  {
    q: "Které zvíře je největší?",
    a: ["Slon", "Modrá velryba", "Žirafa", "Žralok"],
    correct: 1
  }
];

const words = [
  "JABLKO",
  "KNIHA",
  "POČÍTAČ",
  "DRAK",
  "KYTARA",
  "SLUNCE",
  "OKNO",
  "HORA",
  "KÁMEN",
  "VLAK"
];

const truthQuestions = [
  { q: "Slunce je hvězda.", answer: true },
  { q: "Pavouk má šest nohou.", answer: false },
  { q: "Voda za normálního tlaku mrzne při 0 °C.", answer: true },
  { q: "Velryba je ryba.", answer: false },
  { q: "Země obíhá kolem Slunce.", answer: true },
  { q: "Lidské tělo má tři plíce.", answer: false }
];

const voteQuestions = [
  {
    question: "Co bys raději?",
    options: ["Umět létat", "Umět se teleportovat", "Umět být neviditelný"]
  },
  {
    question: "Co je lepší?",
    options: ["Pizza", "Hamburger", "Těstoviny"]
  },
  {
    question: "Kam bys cestoval?",
    options: ["Japonsko", "USA", "Austrálie"]
  }
];

const categories = [
  "Zvíře",
  "Jídlo",
  "Město",
  "Sport",
  "Povolání",
  "Věc"
];

// =============================================
// SPUŠTĚNÍ HRY
// =============================================

function startGame(socket) {
  const room = getRoom(socket);

  if (!room) {
    return sendError(socket, "Nejsi v místnosti.");
  }

  if (!isHost(room, socket)) {
    return sendError(socket, "Hru může spustit pouze hostitel.");
  }

  if (room.phase !== "lobby") {
    return sendError(socket, "Hra už běží.");
  }

  if (!room.game || !GAMES[room.game]) {
    return sendError(socket, "Nejdříve vyber hru.");
  }

  const min = minimumPlayers(room.game);

  if (room.players.length < min) {
    return sendError(socket, `Potřebuješ alespoň ${min} hráče.`);
  }

  room.timers.forEach(clearTimeout);
  room.timers = [];

  room.round++;
  room.phase = "playing";
  room.gameData = {};

  const players = room.players;

  switch (room.game) {

    case "reaction":
      room.gameData = {
        go: false,
        ready: [],
        eliminated: []
      };

      room.message = "Čekej na zelenou!";

      schedule(room, () => {
        if (room.phase !== "playing") return;

        room.gameData.go = true;
        room.message = "TEĎ KLIKEJ!";
      }, 2000 + Math.floor(Math.random() * 4000));

      break;

    case "quiz":
      room.gameData = {
        questions: shuffle(questions).slice(0, 5),
        question: 0,
        answered: []
      };

      room.message = "Odpověz správně na otázku!";
      break;

    case "word":
      room.gameData = {
        word: randomItem(words),
        guessed: [],
        wrong: []
      };

      room.message = "Hádejte písmena tajného slova!";
      break;

    case "tictactoe":
      room.gameData = {
        board: Array(9).fill(null),
        x: players[0].id,
        o: players[1].id,
        turn: players[0].id
      };

      room.message = "Hraje hráč X.";
      break;

    case "rps":
      room.gameData = {
        moves: {},
        submitted: [],
        moveCount: 0
      };

      room.message = "Vyber kámen, nůžky nebo papír!";
      break;

    case "number":
      room.gameData = {
        secret: Math.floor(Math.random() * 100) + 1,
        attempts: []
      };

      room.message = "Hádej číslo od 1 do 100!";
      break;

    case "dice":
      room.gameData = {
        rolls: {}
      };

      room.message = "Hoď kostkou!";
      break;

    case "chain":
      room.gameData = {
        words: [],
        currentPlayer: players[0].id
      };

      room.message = "Začněte slovní řetěz!";
      break;

    case "vote": {
      const q = randomItem(voteQuestions);

      room.gameData = {
        question: q.question,
        options: q.options,
        votes: {},
        submitted: []
      };

      room.message = "Hlasujte!";
      break;
    }

    case "truth":
      room.gameData = {
        question: randomItem(truthQuestions),
        answers: {},
        submitted: []
      };

      room.message = "Rozhodni, jestli je tvrzení pravda!";
      break;

    case "category":
      room.gameData = {
        category: randomItem(categories),
        letter: randomItem("ABCDEFGHIJKLMNOPRSTUVZ".split("")),
        answers: {},
        submitted: []
      };

      room.message = "Napiš slovo podle kategorie!";
      break;

    default:
      return sendError(socket, "Neznámá hra.");
  }

  broadcastState(room);
}

// =============================================
// ZAČÁTEK ZPRACOVÁNÍ HERNÍCH AKCÍ
// =============================================

function handleGameAction(socket, data) {
  const room = getRoom(socket);

  if (!room) {
    return sendError(socket, "Nejsi v místnosti.");
  }

  if (room.phase !== "playing") {
    return sendError(socket, "Hra právě neběží.");
  }

  const player = getPlayer(room, socket.id);

  if (!player) {
    return sendError(socket, "Nejsi hráčem této místnosti.");
  }

  const value = data && typeof data === "object" &&
    Object.hasOwn(data, "value")
      ? data.value
      : undefined;

  const d = room.gameData;

  switch (room.game) {

    // 1. RYCHLÝ PRST

    case "reaction": {
      if (d.ready.includes(socket.id)) return;
      if (d.eliminated.includes(socket.id)) return;

      if (!d.go) {
        d.eliminated.push(socket.id);
        room.message = `${player.name} klikl příliš brzy!`;

        if (d.eliminated.length >= room.players.length) {
          finishGame(room, "Všichni klikli příliš brzy!");
          return;
        }

        break;
      }

      d.ready.push(socket.id);
      addScore(room, socket.id, 1);

      room.message = `${player.name} zareagoval!`;

      if (d.ready.length >= room.players.length) {
        finishGame(room, "Všichni dokončili reakci!");
        return;
      }

      break;
    }

    // 2. KVÍZ

    case "quiz": {
      const q = d.questions[d.question];

      if (!q || d.answered.includes(socket.id)) return;

      if (!Number.isInteger(value) || value < 0 || value >= q.a.length) {
        return sendError(socket, "Neplatná odpověď.");
      }

      d.answered.push(socket.id);

      if (value === q.correct) {
        addScore(room, socket.id, 2);
        room.message = `${player.name} odpověděl správně!`;
      } else {
        room.message = `${player.name} odpověděl špatně.`;
      }

      if (d.answered.length >= room.players.length) {
        if (d.question + 1 >= d.questions.length) {
          finishGame(room, "Kvíz skončil!");
          return;
        }

        schedule(room, () => {
          if (room.phase !== "playing") return;

          d.question++;
          d.answered = [];
          room.message = "Další otázka!";
        }, 1800);
      }

      break;
    }

    // 3. HÁDEJ SLOVO

    case "word": {
      if (typeof value !== "string") return;

      const letter = value.toUpperCase();

      if (!/^[A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ]$/.test(letter)) {
        return sendError(socket, "Zadej jedno písmeno.");
      }

      if (d.guessed.includes(letter) || d.wrong.includes(letter)) return;

      if (d.word.includes(letter)) {
        d.guessed.push(letter);
        addScore(room, socket.id, 1);
      } else {
        d.wrong.push(letter);
      }

      const won = [...d.word].every(
        char => d.guessed.includes(char)
      );

      if (won) {
        finishGame(room, `${player.name} uhodl slovo ${d.word}!`);
        return;
      }

      if (d.wrong.length >= 7) {
        finishGame(room, `Slovo bylo ${d.word}.`);
        return;
      }

      break;
    }

    // 4. PIŠKVORKY

    case "tictactoe": {
      if (!Number.isInteger(value) || value < 0 || value > 8) return;
      if (socket.id !== d.x && socket.id !== d.o) return;
      if (d.turn !== socket.id || d.board[value] !== null) return;

      const symbol = socket.id === d.x ? "X" : "O";

      d.board[value] = symbol;

      const wins = [
        [0,1,2], [3,4,5], [6,7,8],
        [0,3,6], [1,4,7], [2,5,8],
        [0,4,8], [2,4,6]
      ];

      const won = wins.some(line =>
        line.every(index => d.board[index] === symbol)
      );

      if (won) {
        addScore(room, socket.id, 3);
        finishGame(room, `${player.name} vyhrál piškvorky!`);
        return;
      }

      if (d.board.every(Boolean)) {
        finishGame(room, "Remíza!");
        return;
      }

      d.turn = d.turn === d.x ? d.o : d.x;
      room.message = `Na tahu je ${getPlayer(room, d.turn)?.name}.`;

      break;
    }

    // POKRAČOVÁNÍ V 2/2

// =============================================
// 5. KÁMEN, NŮŽKY, PAPÍR
// =============================================

    case "rps": {
      if (!["rock", "paper", "scissors"].includes(value)) return;
      if (d.submitted.includes(socket.id)) return;

      d.moves[socket.id] = value;
      d.submitted.push(socket.id);
      d.moveCount = d.submitted.length;

      if (d.submitted.length >= room.players.length) {
        const beats = {
          rock: "scissors",
          scissors: "paper",
          paper: "rock"
        };

        const moves = Object.values(d.moves);
        const unique = [...new Set(moves)];

        let winners = [];

        if (unique.length === 2) {
          const winningMove = unique.find(
            move => beats[move] === unique.find(other => other !== move)
          );

          winners = room.players.filter(
            p => d.moves[p.id] === winningMove
          );
        }

        winners.forEach(p => addScore(room, p.id, 2));

        finishGame(
          room,
          winners.length
            ? "Vyhráli: " + winners.map(p => p.name).join(", ")
            : "Remíza! Nikdo nevyhrál."
        );

        return;
      }

      room.message =
        `Odevzdáno ${d.submitted.length}/${room.players.length} tahů.`;

      break;
    }

// =============================================
// 6. HÁDEJ ČÍSLO
// =============================================

    case "number": {
      if (!Number.isInteger(value) || value < 1 || value > 100) {
        return sendError(socket, "Zadej číslo od 1 do 100.");
      }

      if (d.attempts.some(x => x.id === socket.id)) return;

      d.attempts.push({
        id: socket.id,
        value
      });

      if (value === d.secret) {
        addScore(room, socket.id, 5);
        finishGame(room, `${player.name} uhodl číslo ${d.secret}!`);
        return;
      }

      room.message =
        `${player.name}: ${value < d.secret ? "Zkus vyšší číslo." : "Zkus nižší číslo."}`;

      if (d.attempts.length >= room.players.length) {
        finishGame(room, `Nikdo neuhodl. Správné číslo bylo ${d.secret}.`);
        return;
      }

      break;
    }

// =============================================
// 7. KOSTKOVÁ BITVA
// =============================================

    case "dice": {
      if (value !== "roll") return;

      if (Object.hasOwn(d.rolls, socket.id)) return;

      const roll = Math.floor(Math.random() * 6) + 1;

      d.rolls[socket.id] = roll;

      room.message = `${player.name} hodil ${roll}.`;

      if (Object.keys(d.rolls).length >= room.players.length) {
        const max = Math.max(...Object.values(d.rolls));

        const winners = room.players.filter(
          p => d.rolls[p.id] === max
        );

        winners.forEach(p => addScore(room, p.id, 2));

        finishGame(
          room,
          `Nejvyšší hod: ${max}. Vítězové: ${winners.map(p => p.name).join(", ")}`
        );

        return;
      }

      break;
    }

// =============================================
// 8. SLOVNÍ ŘETĚZ
// =============================================

    case "chain": {
      if (d.currentPlayer !== socket.id) return;
      if (typeof value !== "string") return;

      const word = value.trim().toLocaleLowerCase("cs");

      if (!/^[a-záčďéěíňóřšťúůýž]{2,20}$/i.test(word)) {
        return sendError(socket, "Zadej platné slovo.");
      }

      const previous = d.words.at(-1)?.word;

      if (previous && !word.startsWith(previous.slice(-1))) {
        return sendError(
          socket,
          `Slovo musí začínat na ${previous.slice(-1)}.`
        );
      }

      if (d.words.some(item => item.word === word)) {
        return sendError(socket, "Toto slovo už bylo použito.");
      }

      d.words.push({
        id: socket.id,
        word
      });

      addScore(room, socket.id, 1);

      const index = room.players.findIndex(
        p => p.id === socket.id
      );

      d.currentPlayer =
        room.players[(index + 1) % room.players.length].id;

      room.message = `${player.name} přidal slovo ${word}.`;

      break;
    }

// =============================================
// 9. HLASOVACÍ SOUBOJ
// =============================================

    case "vote": {
      if (!Number.isInteger(value)) return;
      if (value < 0 || value >= d.options.length) return;
      if (d.submitted.includes(socket.id)) return;

      d.votes[socket.id] = value;
      d.submitted.push(socket.id);

      if (d.submitted.length >= room.players.length) {
        const counts = d.options.map((_, index) =>
          Object.values(d.votes).filter(v => v === index).length
        );

        const max = Math.max(...counts);

        const winningOptions = d.options.filter(
          (_, index) => counts[index] === max
        );

        const winners = room.players.filter(
          p => counts[d.votes[p.id]] === max
        );

        winners.forEach(p => addScore(room, p.id, 2));

        finishGame(
          room,
          `Nejvíce hlasů získalo: ${winningOptions.join(", ")}`
        );

        return;
      }

      room.message =
        `Hlasovalo ${d.submitted.length}/${room.players.length} hráčů.`;

      break;
    }

// =============================================
// 10. PRAVDA NEBO LEŽ
// =============================================

    case "truth": {
      if (typeof value !== "boolean") return;
      if (d.submitted.includes(socket.id)) return;

      d.answers[socket.id] = value;
      d.submitted.push(socket.id);

      if (value === d.question.answer) {
        addScore(room, socket.id, 2);
      }

      if (d.submitted.length >= room.players.length) {
        finishGame(
          room,
          "Správná odpověď: " +
          (d.question.answer ? "Pravda" : "Lež")
        );

        return;
      }

      room.message =
        `Odpovědělo ${d.submitted.length}/${room.players.length} hráčů.`;

      break;
    }

// =============================================
// 11. SLOVNÍ VÝZVA
// =============================================

    case "category": {
      if (typeof value !== "string") return;
      if (d.submitted.includes(socket.id)) return;

      const answer = value.trim();

      if (!/^[a-záčďéěíňóřšťúůýž]+$/i.test(answer)) {
        return sendError(socket, "Zadej platné slovo.");
      }

      if (
        !answer.toLocaleLowerCase("cs")
          .startsWith(d.letter.toLowerCase())
      ) {
        return sendError(
          socket,
          `Slovo musí začínat na ${d.letter}.`
        );
      }

      d.answers[socket.id] = answer;
      d.submitted.push(socket.id);

      addScore(room, socket.id, 1);

      if (d.submitted.length >= room.players.length) {
        finishGame(room, "Slovní výzva dokončena!");
        return;
      }

      room.message =
        `Odpovědělo ${d.submitted.length}/${room.players.length} hráčů.`;

      break;
    }

    default:
      return sendError(socket, "Neznámá hra.");
  }

  broadcastState(room);
}

// =============================================
// SOCKET.IO UDÁLOSTI
// =============================================

io.on("connection", socket => {
  console.log("Připojen hráč:", socket.id);

  socket.on("start-game", () => {
    startGame(socket);
  });

  socket.on("game-action", data => {
    handleGameAction(socket, data);
  });

  socket.on("back-to-lobby", () => {
    const room = getRoom(socket);

    if (!room) return;

    if (!isHost(room, socket)) {
      return sendError(socket, "Pouze hostitel může ukončit hru.");
    }

    room.timers.forEach(clearTimeout);
    room.timers = [];

    room.phase = "lobby";
    room.gameData = {};
    room.message = "Vyberte další hru!";

    broadcastState(room);
  });

  socket.on("disconnect", () => {
    console.log("Odpojen hráč:", socket.id);

    const room = getRoom(socket);

    if (!room) return;

    room.players = room.players.filter(
      p => p.id !== socket.id
    );

    if (room.players.length === 0) {
      room.timers.forEach(clearTimeout);
      rooms.delete(room.code);
      return;
    }

    if (room.host === socket.id) {
      room.host = room.players[0].id;
    }

    if (room.phase !== "lobby") {
      room.timers.forEach(clearTimeout);
      room.timers = [];

      room.phase = "lobby";
      room.gameData = {};
      room.message = "Hráč se odpojil. Vyberte další hru.";
    }

    broadcastState(room);
  });
});

// =============================================
// SPUŠTĚNÍ SERVERU
// =============================================

server.listen(PORT, "0.0.0.0", () => {
  console.log("================================");
  console.log("       GAME ZONE SERVER");
  console.log("================================");
  console.log(`Server běží na portu ${PORT}`);
  console.log(`Socket.IO je aktivní`);
  console.log(`Počet her: ${Object.keys(GAMES).length}`);
});
