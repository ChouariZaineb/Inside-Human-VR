const BONES = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[17,0]];
const number = (value, decimals = 1) => Number.isFinite(value) ? value.toFixed(decimals) : '—';
const finite = point => Number.isFinite(point?.x) && Number.isFinite(point?.y);

export class WebcamHandView {
  constructor({onCamera, onStop, onMouse, onCalibrate, onManipulate}) {
    this.root = document.createElement('section');
    this.root.className = 'webcam-hands';
    this.root.hidden = true;
    this.root.innerHTML = `
      <div class="webcam-cursor" hidden aria-hidden="true"></div>
      <aside class="webcam-panel" aria-label="Suivi des mains par webcam">
        <header class="webcam-header"><div><small>MODE BUREAU · MEDIAPIPE</small><h2>Suivi des mains</h2></div><button type="button" data-close aria-label="Arrêter le suivi webcam">✕</button></header>
        <p data-state role="status">Caméra arrêtée.</p>
        <label class="webcam-camera">Caméra <select aria-label="Choisir la caméra"><option value="">Caméra par défaut</option></select></label>
        <button type="button" data-retry>Activer / réessayer</button>
        <label class="webcam-check"><input type="checkbox" data-preview checked> Afficher l’aperçu vidéo</label>
        <div class="webcam-preview"><video autoplay muted playsinline></video><canvas aria-label="Repères de la main"></canvas></div>
        <div class="webcam-actions"><button type="button" data-calibrate>Recentrer l’index</button><button type="button" data-mouse>Clavier et souris</button></div>
        <label class="webcam-check"><input type="checkbox" data-manipulate> Saisir / orienter les organes</label>
        <p class="webcam-hint">Index : viser · Pincer puis ouvrir : sélectionner ou déposer · Deux paumes ouvertes : zoom. Échap : quitter.</p>
        <dl class="webcam-data"><dt>Mains détectées</dt><dd data-hands>0</dd><dt>Repères valides</dt><dd data-points>—</dd><dt>Distance pouce-index (ratio)</dt><dd data-distance>—</dd><dt>Geste</dt><dd data-gesture>—</dd><dt>Objet visé / tenu</dt><dd data-target>—</dd><dt>Dernière action</dt><dd data-action>—</dd><dt>Inférence</dt><dd data-performance>—</dd></dl>
        <p class="webcam-privacy">Images traitées dans ce navigateur, sans enregistrement. Suivi 2D ; profondeur estimée. Distinct de WebXR natif.</p>
      </aside>`;
    this.video = this.root.querySelector('video');
    this.canvas = this.root.querySelector('canvas');
    this.select = this.root.querySelector('select');
    this.cursor = this.root.querySelector('.webcam-cursor');
    this.preview = this.root.querySelector('.webcam-preview');
    this.field = name => this.root.querySelector(`[data-${name}]`);
    this.field('close').addEventListener('click', onStop);
    this.field('mouse').addEventListener('click', onMouse);
    this.field('calibrate').addEventListener('click', onCalibrate);
    this.field('manipulate').addEventListener('change', event => onManipulate(event.target.checked));
    this.field('preview').addEventListener('change', event => { this.preview.hidden = !event.target.checked; });
    this.select.addEventListener('change', () => onCamera(this.select.value));
    this.field('retry').addEventListener('click', () => onCamera(this.select.value));
  }
  show() { this.root.hidden = false; }
  hide() { this.root.hidden = true; this.cursor.hidden = true; }
  setCameras(cameras, selected) {
    this.select.replaceChildren(new Option('Caméra par défaut', ''));
    cameras.forEach((camera, index) => this.select.add(new Option(camera.label || `Caméra ${index + 1}`, camera.deviceId)));
    this.select.value = cameras.some(camera => camera.deviceId === selected) ? selected : '';
  }
  setState({state, message}) {
    this.field('state').textContent = message;
    this.root.dataset.state = state;
    this.field('retry').disabled = state === 'loading';
    this.select.disabled = state === 'loading';
    if (state !== 'active') this.cursor.hidden = true;
  }
  update({frame, hands, pointer, target, held, action, zoom, calibrated}) {
    this.cursor.hidden = !pointer || zoom;
    if (pointer?.point) {
      this.cursor.style.left = `${pointer.point.x * 100}%`;
      this.cursor.style.top = `${pointer.point.y * 100}%`;
      this.cursor.classList.toggle('pinching', pointer.pinching);
      this.cursor.classList.toggle('targeted', Boolean(target || held));
    }
    this.field('hands').textContent = String(hands.filter(hand => hand.tracked).length);
    this.field('points').textContent = hands.map(hand => `${hand.handedness === 'left' ? 'G' : 'D'} : ${hand.validLandmarks}/21`).join(' · ') || '—';
    this.field('distance').textContent = number(pointer?.distance, 3);
    this.field('gesture').textContent = zoom ? 'Zoom à deux mains' : pointer ? (pointer.pinching ? 'Pincement' : 'Pointage') : 'En attente de suivi';
    this.field('target').textContent = held ? `Tenu : ${held}` : target || '—';
    this.field('action').textContent = ({grab:'Saisie', release:'Relâchement', select:'Sélection', cancel:'Annulation'})[action] ?? '—';
    this.field('performance').textContent = frame ? `${number(frame.inferenceHz)} Hz · ${number(frame.inferenceMs)} ms` : '—';
    this.field('calibrate').disabled = !pointer?.rawPoint;
    this.field('calibrate').textContent = calibrated ? 'Recalibrer l’index' : 'Recentrer l’index';
    const w = frame?.width || this.canvas.width, h = frame?.height || this.canvas.height;
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    if (this.preview.hidden || !frame) return;
    for (const points of frame.landmarks) {
      ctx.strokeStyle = '#58e6d8'; ctx.lineWidth = Math.max(2, w / 320);
      for (const [a,b] of BONES) {
        if (!finite(points[a]) || !finite(points[b])) continue;
        ctx.beginPath(); ctx.moveTo((1-points[a].x)*w, points[a].y*h); ctx.lineTo((1-points[b].x)*w, points[b].y*h); ctx.stroke();
      }
      points.forEach((p,i) => {
        if (!finite(p)) return;
        ctx.fillStyle = i === 4 || i === 8 ? '#ffd180' : '#e1fff9';
        ctx.beginPath(); ctx.arc((1-p.x)*w,p.y*h,Math.max(3,w/180),0,Math.PI*2); ctx.fill();
      });
    }
  }
}
