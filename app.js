const STORAGE_KEY = "gym-progress-data-v1";
const SUPABASE_URL = window.SUPABASE_URL || "";
const SUPABASE_ANON_KEY = window.SUPABASE_ANON_KEY || "";

const state = {
  user: null,
  token: null,
  templates: [],
  sessions: [],
  tempExercises: [],
};

const $ = (id) => document.getElementById(id);
const saveLocal = () => localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
const loadLocal = () => Object.assign(state, JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}"));

function notify(message) {
  alert(message);
}

function secondsToClock(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

async function supa(path, method = "GET", body) {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) throw new Error("Supabase non configuré.");
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers: {
      apikey: SUPABASE_ANON_KEY,
      "Content-Type": "application/json",
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(err || "Erreur Supabase");
  }
  return res.status === 204 ? null : res.json();
}

async function signup(email, password) {
  const data = await supa("/auth/v1/signup", "POST", { email, password });
  notify("Compte créé. Vérifie ton email si la confirmation est activée.");
  if (data.access_token) {
    state.token = data.access_token;
    state.user = data.user;
  }
}

async function login(email, password) {
  const data = await supa("/auth/v1/token?grant_type=password", "POST", { email, password });
  state.token = data.access_token;
  state.user = data.user;
  await syncFromCloud();
}

async function syncToCloud() {
  if (!state.user) return;
  await supa(`/rest/v1/workout_data?user_id=eq.${state.user.id}`, "DELETE");
  await supa("/rest/v1/workout_data", "POST", [{ user_id: state.user.id, payload: { templates: state.templates, sessions: state.sessions } }]);
}

async function syncFromCloud() {
  if (!state.user) return;
  const rows = await supa(`/rest/v1/workout_data?select=payload&user_id=eq.${state.user.id}&limit=1`);
  if (rows[0]?.payload) {
    state.templates = rows[0].payload.templates || [];
    state.sessions = rows[0].payload.sessions || [];
  }
  saveLocal();
}

function renderAuth() {
  const authState = $("authState");
  const logoutBtn = $("logoutBtn");
  authState.innerHTML = state.user
    ? `<p>Connecté en tant que <strong>${state.user.email}</strong></p>`
    : `<p>Non connecté · mode hors ligne actif</p>`;
  logoutBtn.classList.toggle("hidden", !state.user);
}

function renderTemplatePreview() {
  $("exercisePreview").innerHTML = state.tempExercises
    .map((ex, i) => `<li>${ex.name} (${ex.category}) · ${ex.sets}x${ex.reps} @ ${ex.weight}kg · repos ${ex.rest}s <button data-remove="${i}" class="ghost">supprimer</button></li>`)
    .join("");
}

function renderTemplates() {
  const host = $("templatesList");
  if (!state.templates.length) {
    host.innerHTML = '<p class="muted">Aucun template pour le moment.</p>';
    renderSessions();
    return;
  }

  host.innerHTML = state.templates
    .map((t) => `
      <article class="card">
        <h3>${t.name}</h3>
        <p class="muted">${t.description || "Sans description"}</p>
        <ul class="list">${t.exercises
          .map((e) => `<li>${e.name} (${e.category}) · ${e.sets}x${e.reps} @ ${e.weight}kg · repos ${e.rest}s</li>`)
          .join("")}</ul>
        <div class="actions"><button data-start="${t.id}">Démarrer la séance</button></div>
      </article>
    `)
    .join("");

  renderSessions();
}

function renderSessions() {
  const container = $("sessionContainer");
  if (!state.sessions.length) {
    container.innerHTML = '<p class="muted">Lance ta première séance depuis un template.</p>';
    return;
  }

  container.innerHTML = "";
  state.sessions.slice().reverse().forEach((session) => {
    const article = document.createElement("article");
    article.className = "card";
    article.innerHTML = `<h3>${session.name}</h3><p class="muted">${new Date(session.date).toLocaleString("fr-FR")}</p>`;

    session.exercises.forEach((ex, exIndex) => {
      const row = document.createElement("div");
      row.className = "session-row";
      row.innerHTML = `
        <strong>${ex.name}</strong> (${ex.category})
        <div class="grid4">
          <label>Séries <input type="number" min="1" value="${ex.sets}" data-field="sets" data-session="${session.id}" data-ex="${exIndex}" /></label>
          <label>Reps <input type="number" min="1" value="${ex.reps}" data-field="reps" data-session="${session.id}" data-ex="${exIndex}" /></label>
          <label>Poids réel <input type="number" min="0" step="0.5" value="${ex.actualWeight ?? ex.weight}" data-field="actualWeight" data-session="${session.id}" data-ex="${exIndex}" /></label>
          <label>Repos ${ex.timer ?? ex.rest}s<button class="ghost" data-timer="${session.id}:${exIndex}">${ex.timerRunning ? "Pause" : "Lancer"}</button></label>
        </div>`;
      article.appendChild(row);
    });

    container.appendChild(article);
  });
}

function bindEvents() {
  $("addExerciseBtn").addEventListener("click", () => {
    const name = $("exerciseName").value.trim();
    if (!name) return notify("Ajoute un nom d'exercice");
    state.tempExercises.push({
      name,
      category: $("exerciseCategory").value,
      sets: Number($("exerciseSets").value),
      reps: Number($("exerciseReps").value),
      weight: Number($("exerciseWeight").value),
      rest: Number($("exerciseRest").value),
    });
    $("exerciseName").value = "";
    renderTemplatePreview();
  });

  $("exercisePreview").addEventListener("click", (e) => {
    const idx = e.target.dataset.remove;
    if (idx === undefined) return;
    state.tempExercises.splice(Number(idx), 1);
    renderTemplatePreview();
  });

  $("templateForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.tempExercises.length) return notify("Ajoute au moins un exercice");
    state.templates.push({
      id: crypto.randomUUID(),
      name: $("templateName").value,
      description: $("templateDescription").value,
      exercises: structuredClone(state.tempExercises),
    });
    state.tempExercises = [];
    e.target.reset();
    renderTemplatePreview();
    renderTemplates();
    saveLocal();
    if (state.user) await syncToCloud();
  });

  $("templatesList").addEventListener("click", async (e) => {
    const id = e.target.dataset.start;
    if (!id) return;
    const template = state.templates.find((t) => t.id === id);
    state.sessions.push({
      id: crypto.randomUUID(),
      name: template.name,
      date: new Date().toISOString(),
      exercises: template.exercises.map((ex) => ({ ...ex, actualWeight: ex.weight, timer: ex.rest, timerRunning: false })),
    });
    renderSessions();
    saveLocal();
    if (state.user) await syncToCloud();
  });

  $("sessionContainer").addEventListener("input", async (e) => {
    const { session: sid, ex, field } = e.target.dataset;
    if (!sid || ex === undefined || !field) return;
    const session = state.sessions.find((s) => s.id === sid);
    session.exercises[Number(ex)][field] = Number(e.target.value);
    saveLocal();
    if (state.user) await syncToCloud();
  });

  $("sessionContainer").addEventListener("click", (e) => {
    const timerData = e.target.dataset.timer;
    if (!timerData) return;
    const [sid, exIndex] = timerData.split(":");
    const session = state.sessions.find((s) => s.id === sid);
    const ex = session.exercises[Number(exIndex)];
    ex.timerRunning = !ex.timerRunning;
    if (ex.timerRunning) {
      ex.intervalId = setInterval(() => {
        ex.timer = Math.max(0, ex.timer - 1);
        if (ex.timer <= 0) {
          clearInterval(ex.intervalId);
          ex.timerRunning = false;
          notify(`Repos terminé pour ${ex.name}`);
        }
        renderSessions();
      }, 1000);
    } else {
      clearInterval(ex.intervalId);
    }
    renderSessions();
  });

  $("authForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await login($("email").value, $("password").value);
      renderAuth();
      renderTemplates();
      notify("Connexion réussie");
    } catch (err) {
      notify(err.message);
    }
  });

  $("signupBtn").addEventListener("click", async () => {
    try {
      await signup($("email").value, $("password").value);
      renderAuth();
      saveLocal();
    } catch (err) {
      notify(err.message);
    }
  });

  $("logoutBtn").addEventListener("click", () => {
    state.user = null;
    state.token = null;
    saveLocal();
    renderAuth();
  });
}

function registerPwa() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js");
  let deferred;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e;
    $("installBtn").classList.remove("hidden");
  });
  $("installBtn").addEventListener("click", async () => {
    if (!deferred) return;
    deferred.prompt();
    await deferred.userChoice;
    deferred = null;
    $("installBtn").classList.add("hidden");
  });
}

(function init() {
  loadLocal();
  state.templates ||= [];
  state.sessions ||= [];
  state.tempExercises ||= [];
  bindEvents();
  renderAuth();
  renderTemplatePreview();
  renderTemplates();
  registerPwa();
})();
