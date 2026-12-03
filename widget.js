// HubSpot-Calling-Widget (Calling Extensions SDK) fuer die Telekom CloudPBX.
// Gibt die Nummer aus HubSpot an die CloudPBX Status-App (localhost) weiter; die Status-App
// startet den Anruf am eigenen Telefon. Danach meldet das Widget HubSpot Beginn und Abschluss,
// damit das Anruffenster schliesst. Es wird nichts in HubSpot protokolliert.
import CallingExtensions from "./vendor/calling-extensions-sdk-0.9.7.esm.js";

const ENDPOINT = "http://localhost:47123";
const TIMEOUT_MS = 15000;

const statusBox = document.getElementById("status");
const retryButton = document.getElementById("retry");

function show(text, kind = "") {
  statusBox.textContent = text;
  statusBox.className = kind;
  retryButton.hidden = kind !== "error";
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
  const number = data?.phoneNumber;
  show(`Wähle ${number} … Bitte am Telefon abheben.`, "busy");

  let callId;
  try {
    callId = (await post("/dial", { number })).callId;
  } catch (error) {
    console.warn("CloudPBX: Anruf fehlgeschlagen", error);
    show(describe(error, number), "error");
    reportToHubSpot(`cloudpbx-${Date.now()}`, number, "FAILED", false);
    return;
  }

  show(`Anruf an ${number} gestartet.`, "ok");
  reportToHubSpot(callId || `cloudpbx-${Date.now()}`, number, "COMPLETED", true);
}

// Meldet HubSpot Beginn, Ende und Abschluss, ohne Aktivitaet anzulegen.
function reportToHubSpot(externalCallId, toNumber, callEndStatus, hideWidget) {
  cti.outgoingCall({ externalCallId, toNumber, callStartTime: Date.now(), createEngagement: false });
  cti.callEnded({ externalCallId, callEndStatus });
  cti.callCompleted({ externalCallId, hideWidget });
}

const cti = new CallingExtensions({
  debugMode: false,
  eventHandlers: {
    onReady: () => {
      cti.initialized({ isLoggedIn: true });
      checkStatusApp();
    },
    onDialNumber: (data) => dial(data),
    defaultEventHandler: () => {},
  },
});

retryButton.addEventListener("click", checkStatusApp);
