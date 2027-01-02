// Page de diagnostic « Capacités WebXR de l'appareil » : /assets/models/sandbox/xr-capabilities.html
// Liste les 10 fonctionnalités de la WebXR Device API demandées, leur usage dans le projet, et leur statut réel.
import { XR_FEATURES, apiPresent, detectModes, probeSession, loadPoster } from '../../../scripts/xr/XRCapabilities.mjs';

const rows = document.getElementById('rows');
const log = document.getElementById('log');
const status = new Map(); // id → texte du statut

function render() {
  rows.innerHTML = '';
  for (const feature of XR_FEATURES) {
    const tr = document.createElement('tr');
    const s = status.get(feature.id);
    tr.innerHTML = `
      <td><strong>${feature.nom}</strong><small><code>${feature.id}</code></small></td>
      <td>${feature.modes.map((m) => m.replace('immersive-', '')).join(', ').toUpperCase()}</td>
      <td class="usage">${feature.usage}<small>Repli : ${feature.repli}</small></td>
      <td class="status" data-s="${s}">${s}</td>`;
    rows.append(tr);
  }
}

const say = (text) => { log.textContent = `${text}\n${log.textContent}`.slice(0, 4000); };

for (const feature of XR_FEATURES) status.set(feature.id, apiPresent(feature) ? 'API présente' : 'indisponible');
render();

const modes = await detectModes();
document.getElementById('modes').innerHTML = [
  ['WebXR', modes.xr], ['Session VR', modes['immersive-vr']], ['Session AR', modes['immersive-ar']],
].map(([label, ok]) => `<span class="chip" data-ok="${Boolean(ok)}">${label} : ${ok ? 'oui' : 'non'}</span>`).join('');
for (const [id, mode] of [['test-vr', 'immersive-vr'], ['test-ar', 'immersive-ar']]) {
  const button = document.getElementById(id);
  button.disabled = !modes[mode];
  if (!modes[mode]) button.title = `${mode} non pris en charge sur cet appareil`;
}
for (const feature of XR_FEATURES) {
  const possible = feature.modes.some((m) => modes[m]);
  if (possible && status.get(feature.id) === 'API présente') status.set(feature.id, 'à tester');
}
render();
say(`Détection : WebXR ${modes.xr ? 'présent' : 'absent'}, VR ${modes['immersive-vr'] ? 'oui' : 'non'}, AR ${modes['immersive-ar'] ? 'oui' : 'non'}.`);

/** Ouvre puis referme une session de test avec toutes les fonctionnalités du mode en facultatif. */
async function test(mode) {
  const wanted = XR_FEATURES.filter((f) => f.modes.includes(mode)).map((f) => f.id);
  const extra = { overlayRoot: document.body };
  if (wanted.includes('image-tracking')) {
    const poster = await loadPoster();
    if (poster) extra.trackedImages = [poster];
  }
  say(`Test ${mode} : demande de ${wanted.join(', ')}…`);
  const result = await probeSession(mode, wanted, extra);
  if (!result.ok) { say(`Test ${mode} : session refusée (${result.error}).`); return; }
  for (const id of wanted) status.set(id, result.enabled.includes(id) ? 'active' : 'refusée');
  render();
  say(`Test ${mode} : accordées → ${result.enabled.join(', ') || 'aucune information (enabledFeatures absent)'}.`);
}
document.getElementById('test-vr').addEventListener('click', () => test('immersive-vr'));
document.getElementById('test-ar').addEventListener('click', () => test('immersive-ar'));
window.__xrCapabilities = { status, modes };
