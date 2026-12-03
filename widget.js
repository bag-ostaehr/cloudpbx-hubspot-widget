// Test-Widget fuer HubSpot (Calling Extensions SDK).
// Prueft, ob das Widget aus dem HubSpot-iframe den lokalen Endpunkt erreicht.
// Es wird nichts gewaehlt und nichts in HubSpot protokolliert.
import CallingExtensions from "./vendor/calling-extensions-sdk-0.9.7.esm.js";

const ENDPOINT = "http://localhost:47123";
const TEST_NUMBER = "+49123456789";

const $ = (id) => document.getElementById(id);

function log(text, data) {
  const line = `${new Date().toLocaleTimeString()} ${text}` +
    (data === undefined ? "" : ` ${JSON.stringify(data)}`);
  $("log").textContent = line + "\n" + $("log").textContent;
}

async function post(path, body) {
  const response = await fetch(ENDPOINT + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CloudPBX": "1" },
    body: JSON.stringify(body ?? {}),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${text}`);
  return JSON.parse(text);
}

async function ping() {
  $("endpoint").textContent = "prüfe …";
  try {
    const result = await post("/ping");
    $("endpoint").textContent = "erreichbar";
    log("Ping ok", result);
  } catch (error) {
    $("endpoint").textContent = "nicht erreichbar: " + error.message;
    log("Ping fehlgeschlagen: " + error.message);
  }
  await showLocalAccessPermission();
}

async function dial(number, source) {
  $("last").textContent = `${number} (${source})`;
  try {
    const result = await post("/dial", { number });
    log("Nummer übergeben", result);
  } catch (error) {
    log("Übergabe fehlgeschlagen: " + error.message);
  }
  await showLocalAccessPermission();
}

// Zeigt den Berechtigungszustand fuer Local Network Access, soweit der Browser ihn kennt.
async function showLocalAccessPermission() {
  const states = [];
  for (const name of ["local-network-access", "loopback-network", "local-network"]) {
    try {
      const status = await navigator.permissions.query({ name });
      states.push(`${name}: ${status.state}`);
    } catch {
      // Browser kennt diese Berechtigung nicht.
    }
  }
  $("lna").textContent = states.length ? states.join(", ") : "Browser meldet keine Berechtigung";
}

const cti = new CallingExtensions({
  debugMode: true,
  eventHandlers: {
    onReady: (data) => {
      log("onReady", data);
      $("hubspot").textContent = "verbunden";
      cti.initialized({ isLoggedIn: true });
    },
    onDialNumber: (data) => {
      log("onDialNumber", data);
      dial(data?.phoneNumber, "HubSpot");
    },
    defaultEventHandler: (data, event) => {
      log("Ereignis " + (event?.data?.type ?? "?"), data);
    },
  },
});

$("ping").addEventListener("click", ping);
$("testdial").addEventListener("click", () => dial(TEST_NUMBER, "Testknopf"));

log(`Seite geladen von ${location.origin}, eingebettet: ${window.self !== window.top}`);
ping();
