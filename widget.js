// HubSpot-Calling-Widget (Calling Extensions SDK) fuer die Telekom CloudPBX.
// Gibt die Nummer aus HubSpot an die CloudPBX Status-App (localhost) weiter; die Status-App startet
// den Anruf am eigenen Telefon und meldet den Gespraechsverlauf. HubSpot legt die Anruf-Aktivitaet an;
// beim Speichern kommen Ergebnis, Dauer und Notizen dazu.
import CallingExtensions from "./vendor/calling-extensions-sdk-0.9.7.esm.js";

const ENDPOINT = "http://localhost:47123";
const TIMEOUT_MS = 15000;
const POLL_MS = 1000;
const MAX_POLL_FAILURES = 5;

const RESULT_TEXT = {
  COMPLETED: "Gespräch beendet",
  NO_ANSWER: "Keine Antwort",
  BUSY: "Besetzt",
  FAILED: "Anruf fehlgeschlagen",
  CANCELED: "Abgebrochen – am eigenen Telefon nicht abgehoben",
};

const $ = (id) => document.getElementById(id);

let call = null; // aktueller Anruf

function show(text, kind = "") {
  $("status").textContent = text;
  $("status").className = kind;
  $("retry").hidden = kind !== "error" || call !== null;
}

class EndpointError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function post(path, body) {
  let response;
  try {
    response = await fetch(ENDPOINT + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CloudPBX": "1" },
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new EndpointError(error.message, 0, error.name === "TimeoutError" ? "timeout" : "unreachable");
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new EndpointError(`HTTP ${response.status}`, response.status, result.error);
  return result;
}

function describe(error, number) {
  switch (error.code) {
    case "unreachable":
      return "Die CloudPBX Status-App ist nicht erreichbar. Bitte die Status-App starten " +
        "(und im Browser den Zugriff auf Apps auf diesem Gerät zulassen).";
    case "timeout":
      return "Die Status-App antwortet nicht. Bitte später erneut versuchen.";
    case "session":
      return "Die Status-App ist nicht an der Telefonanlage angemeldet.";
    case "pbx":
      return "Die Telefonanlage hat den Anruf abgelehnt.";
    case "number":
      return `Die Nummer ${number ?? ""} kann nicht gewählt werden.`;
    default:
      return `Unbekannter Fehler (${error.message}).`;
  }
}

function formatDuration(ms) {
  const seconds = Math.floor(ms / 1000);
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

async function checkStatusApp() {
  try {
    const result = await post("/ping");
    if (result.loggedIn) show("Bereit. Anrufe laufen über dein Telefon.", "ok");
    else show(describe({ code: "session" }), "error");
  } catch (error) {
    console.warn("CloudPBX: Status-App nicht erreichbar", error);
    show(describe(error), "error");
  }
}

async function dial(data) {
  stopCall();
  const number = data?.phoneNumber;
  show(`Wähle ${number} … Bitte am eigenen Telefon abheben.`, "busy");

  let callId;
  try {
    callId = (await post("/dial", { number })).callId;
  } catch (error) {
    console.warn("CloudPBX: Anruf fehlgeschlagen", error);
    show(describe(error, number), "error");
    reportFailure(number);
    return;
  }

  call = {
    externalCallId: callId || `cloudpbx-${Date.now()}`,
    callId,
    number,
    startTime: Date.now(),
    engagementId: null,
    phase: "ringing",
    answeredAt: null,
    result: null,
    durationMs: null,
    pollFailures: 0,
    timer: null,
  };

  $("notes").value = "";
  $("save").disabled = true;
  $("timer").textContent = "";
  $("hint").textContent = "";
  $("call").hidden = false;

  cti.outgoingCall({
    externalCallId: call.externalCallId,
    toNumber: number,
    callStartTime: call.startTime,
    createEngagement: true,
    dialingContext: data,
  });

  if (callId) call.timer = setInterval(poll, POLL_MS);
  else finish(null, null); // Ohne Call-ID kann der Verlauf nicht verfolgt werden.
}

async function poll() {
  const current = call;
  if (!current || current.phase === "ended") return;

  let status;
  try {
    status = await post("/call", { callId: current.callId });
    current.pollFailures = 0;
  } catch (error) {
    if (error.code === "call" || ++current.pollFailures >= MAX_POLL_FAILURES) finish(null, null);
    return;
  }
  if (call !== current) return;

  if (status.phase === "dialing") {
    show(`Wähle ${current.number} …`, "busy");
  } else if (status.phase === "connected") {
    if (current.phase !== "connected") {
      current.answeredAt = Date.now();
      cti.callAnswered({ externalCallId: current.externalCallId });
    }
    show(`Gespräch mit ${current.number}`, "ok");
    $("timer").textContent = formatDuration(Date.now() - current.answeredAt);
  } else if (status.phase === "ended") {
    finish(status.result, status.durationMs);
    return;
  }
  current.phase = status.phase;
}

// Anruf ist zu Ende (result/durationMs null = unbekannt): HubSpot informieren, Speichern freigeben.
function finish(result, durationMs) {
  const current = call;
  clearInterval(current.timer);
  current.phase = "ended";
  current.result = result;
  current.durationMs = durationMs;

  cti.callEnded({
    externalCallId: current.externalCallId,
    engagementId: current.engagementId,
    ...(result ? { callEndStatus: result } : {}),
  });

  const text = result ? RESULT_TEXT[result] : "Gesprächsende unbekannt (Status-App nicht erreichbar).";
  show(text, result === "COMPLETED" ? "ok" : "busy");
  $("timer").textContent = durationMs != null ? formatDuration(durationMs) : "";
  $("save").disabled = false;
  if (!current.engagementId) {
    $("hint").textContent = "Hinweis: HubSpot hat keine Aktivität angelegt, Notizen können nicht gespeichert werden.";
  }
}

function save() {
  const current = call;
  if (!current) return;

  const properties = {
    hs_timestamp: current.startTime,
    hs_call_direction: "OUTBOUND",
    hs_call_to_number: current.number,
    hs_call_body: toHtml($("notes").value),
  };
  if (current.result) properties.hs_call_status = current.result;
  if (current.durationMs != null) properties.hs_call_duration = String(current.durationMs);

  cti.callCompleted({
    externalCallId: current.externalCallId,
    engagementId: current.engagementId ?? undefined,
    hideWidget: true,
    engagementProperties: current.engagementId ? properties : undefined,
  });
  call = null;
  $("call").hidden = true;
  checkStatusApp();
}

function toHtml(text) {
  const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return escaped.replace(/\r?\n/g, "<br>");
}

// Waehlen gescheitert: HubSpot meldet den Anruf als fehlgeschlagen, ohne Aktivitaet anzulegen.
function reportFailure(number) {
  const externalCallId = `cloudpbx-${Date.now()}`;
  cti.outgoingCall({ externalCallId, toNumber: number, callStartTime: Date.now(), createEngagement: false });
  cti.callEnded({ externalCallId, callEndStatus: "FAILED" });
  cti.callCompleted({ externalCallId, hideWidget: false });
}

function stopCall() {
  if (call?.timer) clearInterval(call.timer);
  call = null;
  $("call").hidden = true;
}

const cti = new CallingExtensions({
  debugMode: false,
  eventHandlers: {
    onReady: () => {
      cti.initialized({ isLoggedIn: true });
      checkStatusApp();
    },
    onDialNumber: (data) => dial(data),
    onCreateEngagementSucceeded: (data) => {
      if (!call) return;
      call.engagementId = data?.engagementId ?? null;
      if (call.engagementId) $("hint").textContent = "";
    },
    onCreateEngagementFailed: (data) => console.warn("CloudPBX: Aktivität nicht angelegt", data),
    onUpdateEngagementFailed: (data) => console.warn("CloudPBX: Aktivität nicht aktualisiert", data),
    defaultEventHandler: () => {},
  },
});

$("retry").addEventListener("click", checkStatusApp);
$("save").addEventListener("click", save);
