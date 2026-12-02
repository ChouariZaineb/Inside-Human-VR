/**
 * Narration.mjs — Explication parlée d'une visite guidée, avec repli automatique.
 *
 * Trois modes, choisis au démarrage (detect) :
 *   'fichiers'    : narration préenregistrée assets/audio/narration/<prefixe>-01.mp3 … (prioritaire si présente) ;
 *   'synthese'    : voix du navigateur (Voice.mjs, Web Speech API fr-FR) ;
 *   'sous-titres' : ni l'un ni l'autre : la visite avance selon la durée de chaque chapitre.
 * Les sous-titres affichent toujours le même texte que la voix.
 *
 *   const narration = new Narration( { voice, audio, prefix: 'lungs' } );
 *   await narration.detect();
 *   await narration.play( 0, texte );    // promesse résolue à la fin de la lecture (ou tout de suite si muette)
 *   narration.stop() / pause() / resume() / setRate( 1.25 )
 *
 * Une seule lecture à la fois : chaque play() interrompt la précédente (jamais de voix qui se chevauchent).
 * La touche V (voix) coupe aussi la narration préenregistrée ; la touche M (muet) la rend silencieuse.
 * Pendant la lecture, l'ambiance sonore est baissée (AudioManager.duck).
 */
export class Narration {

	/**
	 * @param {Object} options
	 * @param {import('./Voice.mjs').Voice} [options.voice]
	 * @param {import('./AudioManager.mjs').AudioManager} [options.audio]
	 * @param {string} [options.prefix='lungs'] - Nom des fichiers (lungs-01.mp3…).
	 * @param {string} [options.base] - Racine du site (Vite BASE_URL).
	 */
	constructor( { voice = null, audio = null, prefix = 'lungs', base = import.meta.env?.BASE_URL ?? './' } = {} ) {

		this.voice = voice;
		this.audio = audio;
		this.prefix = prefix;
		this.base = base;
		/** @type {'fichiers'|'synthese'|'sous-titres'|null} */
		this.mode = null;
		this.rate = 1;
		this._element = null;
		this._token = 0;
		this._detecting = null;

	}

	/** Vrai si une voix doit être entendue (sinon la visite avance selon les durées). */
	get audible() {

		return this.mode !== 'sous-titres' && ( ! this.voice || this.voice.enabled );

	}

	/** Choisit le mode : fichiers présents ? voix du navigateur disponible ? sinon sous-titres seuls. */
	detect() {

		this._detecting ??= ( async () => {

			try {

				const response = await fetch( this._url( 0 ), { method: 'HEAD' } );
				const type = response.headers.get( 'content-type' ) ?? '';
				// Le serveur de développement renvoie index.html pour un fichier absent : on vérifie le type.
				if ( response.ok && type.startsWith( 'audio' ) ) return ( this.mode = 'fichiers' );

			} catch { /* hors ligne et pas en cache : on essaie la synthèse */ }
			this.mode = this.voice?.supported ? 'synthese' : 'sous-titres';
			return this.mode;

		} )();
		return this._detecting;

	}

	/**
	 * Lit le texte du chapitre `index`. Résolue à la fin (ou immédiatement si la voix est coupée).
	 * @param {number} index
	 * @param {string} text
	 */
	async play( index, text ) {

		this.stop();
		const token = ++ this._token;
		await this.detect();
		if ( token !== this._token || ! this.audible ) return;
		this.audio?.duck( true );
		try {

			if ( this.mode === 'fichiers' ) await this._playFile( index, token );
			else if ( this.mode === 'synthese' ) {

				this.voice.rate = 0.95 * this.rate;
				await this.voice.speak( text );

			}

		} finally {

			if ( token === this._token ) this.audio?.duck( false );

		}

	}

	stop() {

		this._token ++;
		this.voice?.stop();
		if ( this._element ) {

			this._element.pause();
			this._element.onended = this._element.onerror = null;
			this._finish?.();

		}
		this.audio?.duck( false );

	}

	pause() {

		if ( this.mode === 'fichiers' ) this._element?.pause();
		else this.voice?.pause();

	}

	resume() {

		if ( this.mode === 'fichiers' ) this._element?.play().catch( () => {} );
		else this.voice?.resume();

	}

	/** Vitesse de lecture (0,8 à 1,5), appliquée aussi à la lecture en cours. */
	setRate( rate ) {

		this.rate = rate;
		if ( this._element ) this._element.playbackRate = rate;

	}

	_url( index ) {

		return `${this.base}assets/audio/narration/${this.prefix}-${String( index + 1 ).padStart( 2, '0' )}.mp3`;

	}

	_playFile( index, token ) {

		return new Promise( ( resolve ) => {

			const element = ( this._element ??= new Audio() );
			this._finish = () => { this._finish = null; resolve(); };
			element.src = this._url( index );
			element.playbackRate = this.rate;
			element.muted = Boolean( this.audio?.muted );
			element.onended = element.onerror = () => { if ( token === this._token ) this._finish?.(); };
			element.play().catch( () => this._finish?.() ); // lecture refusée (pas encore de geste) : on continue sans voix

		} );

	}

	/** Suit la touche M : la narration se tait aussi. */
	syncMute() {

		if ( this._element ) this._element.muted = Boolean( this.audio?.muted );

	}

	dispose() {

		this.stop();
		this._element = null;

	}

}
