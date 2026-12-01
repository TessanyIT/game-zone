
"use strict";

const $ = id => document.getElementById(id);

if (typeof io !== "function") {
  $("connection").textContent = "● Socket.IO se nenačetlo";
  throw new Error("Socket.IO klient není dostupný.");
}

const socket = io({
  reconnection: true,
  reconnectionAttempts: Infinity,
  timeout: 10000
});

let roomCode = null;
let state = null;
let selectedGame = null;

const names = {
  reaction: "⚡ Rychlý prst",
  quiz: "🧠 Kvíz Battle",
  word: "🔤 Hádej slovo",
  tictactoe: "⭕ Piškvorky",
  rps: "✊ Kámen, nůžky, papír",
  number: "🔢 Hádej číslo",
  dice: "🎲 Kostková bitva",
  chain: "🔤 Slovní řetěz",
  vote: "🗳️ Hlasovací souboj",
  truth: "🤔 Pravda nebo lež",
  category: "🧠 Slovní výzva"
};

const minimum = {
  reaction: 2,
  quiz: 2,
  word: 2,
  tictactoe: 2,
  rps: 2,
  number: 2,
  dice: 3,
  chain: 3,
  vote: 3,
  truth: 3,
  category: 3
};

function error(message) {
  $("error").textContent = message || "";
}

function emit(name, data) {
  if (!socket.connected) {
    error("Nejsi připojen k serveru.");
    return;
  }

  error("");
  socket.emit(name, data);
}

function action(value) {
  emit("game-action", { value });
}

function addText(parent, tag, value, className = "") {
  const element = document.createElement(tag);
  element.textContent = String(value ?? "");
  element.className = className;
  parent.append(element);
  return element;
}

function addButton(parent, value, callback, className = "game-button") {
  const button = document.createElement("button");

  button.type = "button";
  button.textContent = value;
  button.className = className;
  button.addEventListener("click", callback);

  parent.append(button);
  return button;
}

function show(section) {
  ["login", "lobby", "playing"].forEach(id => {
    const element = $(id);
    if (element) {
      element.classList.toggle("hidden", id !== section);
    }
  });
}

// =====================================
// PŘIHLÁŠENÍ
// =====================================

function getName() {
  const value = $("name").value.trim();

  if (!value || value.length > 20) {
    error("Zadej přezdívku o délce 1–20 znaků.");
    return null;
  }

  return value;
}

$("create").addEventListener("click", () => {
  const name = getName();
  if (name) emit("create-room", { name });
});

$("join").addEventListener("click", () => {
  const name = getName();
  if (!name) return;

  const code = $("code").value.trim().toUpperCase();

  if (!/^[A-Z0-9]{6}$/.test(code)) {
    return error("Zadej platný šestimístný kód.");
  }

  emit("join-room", { name, code });
});

$("code").addEventListener("input", () => {
  $("code").value = $("code").value
    .replace(/[^a-z0-9]/gi, "")
    .slice(0, 6)
    .toUpperCase();
});

$("copy-code").addEventListener("click", async () => {
  if (!roomCode) return;

  try {
    await navigator.clipboard.writeText(roomCode);
    error("Kód místnosti zkopírován!");
  } catch {
    error("Kód místnosti: " + roomCode);
  }
});

// =====================================
// SOCKET.IO
// =====================================

socket.on("connect", () => {
  $("connection").textContent = "● Připojeno";
  $("connection").style.color = "#20d58a";
  error("");
});

socket.on("disconnect", () => {
  $("connection").textContent = "● Odpojeno";
  $("connection").style.color = "#ff7777";
  error("Spojení přerušeno. Připojuji znovu...");
});

socket.on("connect_error", err => {
  $("connection").textContent = "● Chyba připojení";
  $("connection").style.color = "#ff7777";
  error(err.message);
});

socket.on("error-message", message => {
  error(message);
});

socket.on("room-created", code => {
  roomCode = code;
  $("room-code").textContent = code;
  show("lobby");
});

socket.on("room-joined", code => {
  roomCode = code;
  $("room-code").textContent = code;
  show("lobby");
});

socket.on("state", s => {
  if (!s || !Array.isArray(s.players)) return;

  state = s;
  roomCode = s.code;
  selectedGame = s.game;

  $("room-code").textContent = s.code;

  renderState(s);
});

// =====================================
// LOBBY A VÝBĚR HRY
// =====================================

$("game-list").addEventListener("click", event => {
  const card = event.target.closest("[data-game]");

  if (!card || !state) return;

  if (state.host !== socket.id) {
    return error("Pouze hostitel může vybrat hru.");
  }

  if (state.phase !== "lobby") return;

  const game = card.dataset.game;

  if (!Object.hasOwn(names, game)) return;

  selectedGame = game;

  // Okamžitá vizuální odezva.
  document.querySelectorAll("[data-game]").forEach(item => {
    item.classList.toggle(
      "selected",
      item.dataset.game === game
    );
  });

  // Výběr se odešle serveru.
  emit("select-game", game);
});

$("start").addEventListener("click", () => {
  if (!state) return;

  if (state.host !== socket.id) {
    return error("Pouze hostitel může spustit hru.");
  }

  if (!state.game) {
    return error("Nejdříve vyber hru.");
  }

  if (state.players.length < (minimum[state.game] || 2)) {
    return error("V místnosti není dost hráčů.");
  }

  emit("start-game");
});

$("back").addEventListener("click", () => {
  emit("back-to-lobby");
});

// =====================================
// VYKRESLENÍ STAVU
// =====================================

function renderState(s) {
  renderPlayers(s);
  renderScoreboard(s);

  $("status").textContent = s.message || "";

  const isHost = s.host === socket.id;
  const isLobby = s.phase === "lobby";

  document.querySelectorAll("[data-game]").forEach(card => {
    const game = card.dataset.game;
    const selected = game === s.game;

    card.classList.toggle("selected", selected);
    card.disabled = !isHost || !isLobby;

    const count = minimum[game] || 2;
    const small = card.querySelector("small");

    if (small) {
      small.textContent =
        `${count}+ hráči` +
        (card.classList.contains("new-game") ? " · NOVÁ" : "");
    }
  });

  const start = $("start");

  const canStart =
    isHost &&
    isLobby &&
    Boolean(s.game) &&
    s.players.length >= (minimum[s.game] || 2);

  start.classList.toggle("hidden", !canStart);
  start.disabled = !canStart;

  if (isLobby) {
    show("lobby");
  } else {
    show("playing");
    renderGame(s);
  }
}

function renderPlayers(s) {
  const container = $("players");
  container.replaceChildren();

  s.players.forEach(p => {
    const row = document.createElement("div");
    row.className = "player";

    addText(row, "span", p.name + (p.id === s.host ? " 👑" : ""));
    addText(row, "strong", `${p.score} bodů`);

    container.append(row);
  });
}

function renderScoreboard(s) {
  const container = $("scoreboard");
  container.replaceChildren();

  [...s.players]
    .sort((a, b) => b.score - a.score)
    .forEach((p, index) => {
      const row = document.createElement("div");
      row.className = "score-row";

      addText(row, "span", `${index + 1}. ${p.name}`);
      addText(row, "strong", `${p.score} bodů`);

      container.append(row);
    });
}

// =====================================
// HERNÍ PLOCHA
// =====================================

function renderGame(s) {
  const d = s.gameData || {};
  const content = $("game-content");

  content.replaceChildren();

  $("game-title").textContent = names[s.game] || "Hra";
  $("game-round").textContent = `Kolo ${s.round}`;
  $("game-status").textContent = s.message || "";

  const playing = s.phase === "playing";
  const result = s.phase === "result";

  $("back").classList.toggle(
    "hidden",
    !result || s.host !== socket.id
  );

  // 1. RYCHLÝ PRST

  if (s.game === "reaction") {
    const ready = (d.ready || []).includes(socket.id);
    const eliminated = (d.eliminated || []).includes(socket.id);

    const button = addButton(
      content,
      d.go ? "KLIKEJ!" : "ČEKEJ...",
      () => action(null),
      "reaction-button"
    );

    button.classList.toggle("go", Boolean(d.go));
    button.disabled = !playing || !d.go || ready || eliminated;

    if (eliminated) addText(content, "p", "Klikl jsi příliš brzy!");
    if (ready) addText(content, "p", "Reakce zaznamenána.");
  }

  // 2. KVÍZ BATTLE

  if (s.game === "quiz") {
    const q = d.questions?.[d.question];
    const answered = (d.answered || []).includes(socket.id);

    if (q) {
      addText(content, "h3", q.q);

      q.a.forEach((answer, index) => {
        const b = addButton(
          content,
          `${index + 1}. ${answer}`,
          () => action(index)
        );

        b.disabled = !playing || answered;
      });

      if (answered) addText(content, "p", "Odpověď odeslána.");
    }
  }

  // 3. HÁDEJ SLOVO

  if (s.game === "word") {
    const word = d.word || "";
    const guessed = d.guessed || [];
    const wrong = d.wrong || [];

    addText(
      content,
      "div",
      [...word].map(c => guessed.includes(c) ? c : "_").join(" "),
      "word"
    );

    addText(content, "p", `Špatná písmena: ${wrong.join(", ")}`);

    if (playing) {
      const grid = document.createElement("div");
      grid.className = "letter-grid";

      "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").forEach(letter => {
        const b = addButton(grid, letter, () => action(letter));
        b.disabled = guessed.includes(letter) || wrong.includes(letter);
      });

      content.append(grid);
    }
  }

  // 4. PIŠKVORKY

  if (s.game === "tictactoe") {
    const grid = document.createElement("div");
    grid.className = "ttt-board";

    const isPlayer = socket.id === d.x || socket.id === d.o;

    (d.board || []).forEach((cell, index) => {
      const b = addButton(grid, cell || "", () => action(index), "ttt-cell");

      b.disabled =
        !playing ||
        Boolean(cell) ||
        d.turn !== socket.id ||
        !isPlayer;
    });

    content.append(grid);

    addText(
      content,
      "p",
      isPlayer ? `Hraješ za ${socket.id === d.x ? "X" : "O"}` : "Jsi divák."
    );
  }

  // 5. KÁMEN, NŮŽKY, PAPÍR

  if (s.game === "rps") {
    const submitted = (d.submitted || []).includes(socket.id);

    if (playing && !submitted) {
      [
        ["✊ Kámen", "rock"],
        ["✌️ Nůžky", "scissors"],
        ["✋ Papír", "paper"]
      ].forEach(([label, value]) => {
        addButton(content, label, () => action(value));
      });
    } else if (playing) {
      addText(content, "p", `Tah odeslán. ${d.moveCount}/${s.players.length} hráčů.`);
    }

    if (result) {
      const labels = {
        rock: "Kámen",
        scissors: "Nůžky",
        paper: "Papír"
      };

      Object.entries(d.moves || {}).forEach(([id, move]) => {
        const p = s.players.find(x => x.id === id);
        if (p) addText(content, "p", `${p.name}: ${labels[move]}`);
      });
    }
  }

  // 6. HÁDEJ ČÍSLO

  if (s.game === "number") {
    const submitted = (d.attempts || []).some(x => x.id === socket.id);

    if (playing && !submitted) {
      const input = document.createElement("input");

      input.type = "number";
      input.min = 1;
      input.max = 100;
      input.placeholder = "Číslo 1–100";

      content.append(input);

      addButton(content, "Odeslat tip", () => {
        const value = Number(input.value);

        if (!Number.isInteger(value) || value < 1 || value > 100) {
          return error("Zadej číslo od 1 do 100.");
        }

        action(value);
      });
    } else if (playing) {
      addText(content, "p", "Tip odeslán.");
    }
  }

  // 7. KOSTKOVÁ BITVA

  if (s.game === "dice") {
    const roll = d.rolls?.[socket.id];

    if (playing && roll === undefined) {
      addButton(content, "🎲 Hodit kostkou", () => action("roll"), "primary");
    } else if (roll !== undefined) {
      addText(content, "div", `🎲 ${roll}`, "result");
    }

    Object.entries(d.rolls || {}).forEach(([id, value]) => {
      const p = s.players.find(x => x.id === id);
      if (p) addText(content, "p", `${p.name}: 🎲 ${value}`);
    });
  }

  // 8. SLOVNÍ ŘETĚZ

  if (s.game === "chain") {
    const words = d.words || [];

    addText(content, "h3", "Použitá slova");

    words.forEach((item, index) => {
      const p = s.players.find(x => x.id === item.id);
      addText(content, "p", `${index + 1}. ${item.word} – ${p?.name || "Hráč"}`);
    });

    const current = s.players.find(x => x.id === d.currentPlayer);

    if (playing && d.currentPlayer === socket.id) {
      addText(content, "p", "Jsi na řadě!");

      const input = document.createElement("input");
      input.maxLength = 20;
      input.placeholder = words.length
        ? `Slovo na ${words.at(-1).word.slice(-1).toUpperCase()}`
        : "Napiš první slovo";

      content.append(input);

      addButton(content, "Odeslat slovo", () => {
        if (!input.value.trim()) return error("Napiš slovo.");
        action(input.value);
      });
    } else if (playing) {
      addText(content, "p", `Na řadě je ${current?.name || "další hráč"}.`);
    }
  }

  // 9. HLASOVACÍ SOUBOJ

  if (s.game === "vote") {
    const voted = (d.submitted || []).includes(socket.id);

    addText(content, "h3", d.question);

    if (playing) {
      (d.options || []).forEach((option, index) => {
        const b = addButton(content, option, () => action(index));
        b.disabled = voted;
      });

      addText(content, "p", `Hlasovalo ${d.submitted?.length || 0}/${s.players.length} hráčů.`);

      if (voted) addText(content, "p", "Tvůj hlas byl zaznamenán.");
    }
  }

  // 10. PRAVDA NEBO LEŽ

  if (s.game === "truth") {
    const question = d.question;
    const answered = (d.submitted || []).includes(socket.id);

    addText(content, "h3", question?.q || "Otázka");

    if (playing) {
      const yes = addButton(content, "✅ Pravda", () => action(true));
      const no = addButton(content, "❌ Lež", () => action(false));

      yes.disabled = answered;
      no.disabled = answered;

      if (answered) addText(content, "p", "Odpověď odeslána.");
    }
  }

  // 11. SLOVNÍ VÝZVA

  if (s.game === "category") {
    const submitted = (d.submitted || []).includes(socket.id);

    addText(content, "h3", `Kategorie: ${d.category}`);
    addText(content, "p", `Začínající písmeno: ${d.letter}`);

    if (playing && !submitted) {
      const input = document.createElement("input");
      input.maxLength = 25;
      input.placeholder = `Slovo na ${d.letter}`;

      content.append(input);

      addButton(content, "Odeslat slovo", () => {
        if (!input.value.trim()) return error("Napiš slovo.");
        action(input.value);
      });
    } else if (playing) {
      addText(content, "p", "Odpověď odeslána.");
    }
  }

  if (result) {
    addText(content, "div", s.message, "result");
  }
}

console.log("Game Zone klient načten.");
