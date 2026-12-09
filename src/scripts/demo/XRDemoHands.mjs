import * as THREE from 'three/webgpu';
import { P_SPACE } from 'iwer';

const HANDS = [ 'left', 'right' ];
const SIDE = { left: 'gauche', right: 'droite' };
const JOINT_COUNT = 25;
const GESTURE_SCENARIOS = new Set( [ 'hand-pinch', 'hand-select', 'hand-grab', 'hand-loss' ] );

function wait( milliseconds ) {

	return new Promise( ( resolve ) => setTimeout( resolve, milliseconds ) );

}

/** Pilote uniquement les sources IWER. Les gestes et les interactions restent dans le moteur. */
export class XRDemoHands {

	constructor( demo ) {

		this.demo = demo;

	}

	get active() {

		return this.demo.device.primaryInputMode === 'hand';

	}

	refresh() {

		const { xr, view } = this.demo;
		const states = xr?.handTracking?.getDiagnostics() ?? [];
		view.setHandMode( this.active );
		for ( const hand of HANDS ) view.setHandState( hand, states.find( ( state ) => state.handedness === hand ) );

	}

	reset() {

		for ( const hand of HANDS ) {

			const input = this.demo.device.hands[ hand ];
			input.poseId = 'default';
			input.updatePinchValue( 0 );
			this.setTracking( hand, true );
			this.demo.setPose( `hand-${hand}`, this.demo.initialPoses[ `hand-${hand}` ] );
			this.demo.view.setHandShape( hand, { pose: 'default', pinch: 0, curl: 0 } );

		}

	}

	async enable() {

		const { demo } = this;
		if ( ! this.active ) this.reset();
		for ( const hand of HANDS ) this.setTracking( hand, true );
		demo.device.primaryInputMode = 'hand';
		await demo.ensureSession();
		const { enabledFeatures } = demo.xr.presenter.session;
		if ( enabledFeatures && ! Array.from( enabledFeatures ).includes( 'hand-tracking' ) ) {

			throw new Error( 'La session IWER n’a pas accordé hand-tracking.' );

		}
		await demo.waitFor( () => HANDS.every( ( hand ) => this.state( hand )?.jointCount === JOINT_COUNT ),
			'IWER n’a pas livré les 25 articulations attendues pour chaque main.' );

	}

	controllers() {

		if ( ! this.active ) return;
		this.demo.device.primaryInputMode = 'controller';
		this.reset();
		this.refresh();

	}

	state( hand ) {

		return this.demo.xr.handTracking.getDiagnostics().find( ( state ) => state.handedness === hand );

	}

	setTracking( hand, tracked ) {

		// Crochet d’émulation IWER seulement. Les XRJointSpace restent dans XRHand,
		// mais XRFrame.getJointPose() et les opérations groupées reflètent la perte.
		const spaces = this.demo.device.hands[ hand ].inputSource.hand.values();
		for ( const space of spaces ) space[ P_SPACE ].tracked = tracked;

	}

	shape( hand, { pose, pinch, finger, curl }, changed ) {

		const input = this.demo.device.hands[ hand ];
		if ( changed === 'pose' ) input.poseId = pose;
		if ( changed === 'pinch' ) input.updatePinchValue( pinch );
		if ( changed === 'finger' || changed === 'curl' ) {

			input.clearFingerPoses();
			input.setFingerPose( finger, 'fist', curl );

		}

	}

	async pinch( hand, closed ) {

		this.demo.device.hands[ hand ].updatePinchValue( Number( closed ) );
		this.demo.view.setHandShape( hand, { pinch: Number( closed ) } );
		await this.demo.nextFrames();
		await this.demo.waitFor( () => this.state( hand )?.pinching === closed,
			`Le moteur n’a pas détecté ${closed ? 'le pincement' : 'l’ouverture'} de la main ${SIDE[ hand ]}.` );

	}

	async prepareGesture( hand ) {

		const { demo } = this;
		const input = demo.device.hands[ hand ];
		try {

			// Une prise manuelle en cours doit être annulée, puisque le geste suivant
			// déplace la main et pourrait déposer l’objet dans une zone de mission.
			if ( this.state( hand )?.pinching || demo.interaction.getHeld( `hand-${hand}` ) ) {

				this.setTracking( hand, false );
				await demo.nextFrames();

			}

		} finally {

			input.poseId = 'default';
			input.updatePinchValue( 0 );
			demo.view.setHandShape( hand, { pose: 'default', pinch: 0, curl: 0 } );
			this.setTracking( hand, true );

		}
		await demo.nextFrames();
		await demo.waitFor( () => this.state( hand )?.tracked && ! this.state( hand ).pinching, 'La main n’a pas retrouvé sa pose ouverte.' );

	}

	async jointPosition( hand, joint ) {

		const { demo } = this;
		const { presenter } = demo.xr;
		const space = demo.device.hands[ hand ].inputSource.hand.get( joint );
		let position;
		const read = ( { frame, referenceSpace } ) => {

			const jointPosition = frame.getJointPose( space, referenceSpace )?.transform.position;
			if ( jointPosition ) position = new THREE.Vector3( jointPosition.x, jointPosition.y, jointPosition.z );

		};
		presenter.addEventListener( 'frame', read );
		try {

			return await demo.waitFor( () => position, `Pose indisponible pour l’articulation ${joint}.` );

		} finally {

			presenter.removeEventListener( 'frame', read );

		}

	}

	async gallery() {

		const { demo } = this;
		if ( demo.levels.currentId !== 'home' ) await demo.levels.goHome();
		demo.setPose( 'head', demo.initialPoses.head );
		await demo.nextFrames();
		demo.teleport.teleportTo( demo.teleport.points[ 0 ], { instant: true } );
		await demo.nextFrames();

	}

	async aimOrgan( hand, organ = 'brain' ) {

		const { demo } = this;
		await this.gallery();
		demo.setPose( `hand-${hand}`, demo.initialPoses[ `hand-${hand}` ] );
		const heart = organ === 'heart';
		const object = await demo.waitFor( () => demo.engine.scene.getObjectByName( heart ? 'coeur' : 'galerie-brain' ),
			'Le modèle anatomique est indisponible.' );
		if ( heart ) this.moveHandNear( hand, object );
		await demo.aim( `hand-${hand}`, object );

	}

	async lungMolecule() {

		const { levels } = this.demo;
		if ( levels.currentId !== 'lungs' ) {

			levels.gameState.unlock( 'lungs' );
			await levels.load( 'lungs' );

		}
		let level = levels.current;
		if ( ! level.molecules.some( ( molecule ) => ! molecule.done && ! molecule.arriving ) ) level = await levels.load( 'lungs' );
		level.beginExploration();
		level.beginMission();
		await this.demo.nextFrames();
		const molecule = level.molecules.find( ( entry ) => ! entry.done && ! entry.arriving && ! entry.grabbed );
		if ( ! molecule ) throw new Error( 'Aucune molécule manipulable n’est disponible dans l’atelier.' );
		return { level, molecule };

	}

	moveHandNear( hand, object ) {

		const { demo } = this;
		const center = object.getWorldPosition( new THREE.Vector3() );
		const near = demo.engine.camera.getWorldPosition( new THREE.Vector3() ).sub( center ).normalize().multiplyScalar( 0.20 ).add( center );
		demo.setPose( `hand-${hand}`, demo.engine.player.worldToLocal( near ) );

	}

	async aimMolecule( hand ) {

		const pickup = await this.lungMolecule();
		this.moveHandNear( hand, pickup.molecule.group );
		await this.demo.aim( `hand-${hand}`, pickup.molecule.group );
		return pickup;

	}

	async grabMolecule( hand ) {

		const pickup = await this.aimMolecule( hand );
		const { interaction } = this.demo;
		await this.pinch( hand, true );
		if ( interaction.getHeld( `hand-${hand}` ) !== pickup.molecule.group ) {

			await this.pinch( hand, false );
			throw new Error( 'Le pincement n’a pas saisi la molécule.' );

		}
		return pickup;

	}

	async moveMolecule( hand, { level, molecule } ) {

		const { demo } = this;
		const handName = `hand-${hand}`;
		const initial = molecule.group.getWorldPosition( new THREE.Vector3() );
		const originalRotation = molecule.group.getWorldQuaternion( new THREE.Quaternion() );
		const destination = level.group.localToWorld( level._slot( molecule.kind.vers, 0, true ) );
		const displacement = destination.sub( initial );
		const position = demo.engine.player.worldToLocal( demo.engine.player.getWorldPosition( new THREE.Vector3() ).add( displacement ) );
		const pose = demo.readPose( handName );
		demo.setPose( handName, { x: pose.x + position.x, y: pose.y + position.y, z: pose.z + position.z, roll: pose.roll + 25 } );
		await demo.nextFrames( 4 );
		const distance = molecule.group.getWorldPosition( new THREE.Vector3() ).distanceTo( initial );
		if ( distance < 0.05 ) throw new Error( 'Le déplacement de la molécule n’a pas été observé.' );
		const angle = THREE.MathUtils.radToDeg( molecule.group.getWorldQuaternion( new THREE.Quaternion() ).angleTo( originalRotation ) );
		return { distance, angle };

	}

	async control( hand, action ) {

		if ( action === 'mode' ) {

			if ( this.active ) this.controllers();
			else await this.enable();
			return this.active ? 'Sources articulaires IWER actives.' : 'Sources manettes IWER actives.';

		}
		if ( action === 'tracking' ) {

			this.setTracking( hand, ! this.state( hand )?.tracked );
			return;

		}
		await this.prepareGesture( hand );
		if ( action === 'organ' ) await this.aimOrgan( hand );
		if ( action === 'heart' ) await this.aimOrgan( hand, 'heart' );
		if ( action === 'molecule' ) await this.aimMolecule( hand );

	}

	async scenario( id ) {

		await this.enable();
		const { demo } = this;
		const hand = 'left';
		if ( GESTURE_SCENARIOS.has( id ) ) await this.prepareGesture( hand );
		switch ( id ) {

			case 'hand-detect': {

				const { grantedFeatures } = demo.xr.getDiagnostics();
				const granted = grantedFeatures?.includes( 'hand-tracking' );
				return `Fonctionnalité ${granted ? 'accordée' : 'observée'} · Deux sources XRInputSource.hand détectées dans la session IWER.`;

			}
			case 'hand-joints':
				return HANDS.map( ( side ) => `Main ${SIDE[ side ]} : ${this.state( side ).jointCount} articulations suivies` ).join( ' · ' );
			case 'hand-fingers': {

				const joint = 'middle-finger-tip';
				const input = demo.device.hands[ hand ];
				input.poseId = 'open';
				const before = await this.jointPosition( hand, joint );
				input.setFingerPose( 'middle', 'fist', 1 );
				demo.view.setHandShape( hand, { pose: 'open', finger: 'middle', curl: 1 } );
				const after = await this.jointPosition( hand, joint );
				return `Extrémité du majeur déplacée de ${( before.distanceTo( after ) * 100 ).toFixed( 1 )} cm dans le repère XR.`;

			}
			case 'hand-pinch': {

				// Éloigner le rayon des structures pendant la démonstration du geste seul.
				demo.setPose( 'hand-left', { ...demo.initialPoses[ 'hand-left' ], pitch: 24 } );
				await this.pinch( hand, false );
				const open = this.state( hand ).pinchDistance;
				await this.pinch( hand, true );
				const closed = this.state( hand ).pinchDistance;
				await wait( 750 );
				await this.pinch( hand, false );
				return `Distance pouce–index : ${( open * 1000 ).toFixed( 1 )} mm ouvert, ${( closed * 1000 ).toFixed( 1 )} mm pincé. Ouverture détectée.`;

			}
			case 'hand-select':
				await this.aimOrgan( hand );
				demo.lastOrgan = null;
				await this.pinch( hand, true );
				await this.pinch( hand, false );
				if ( demo.lastOrgan !== 'brain' ) throw new Error( 'Le geste n’a pas sélectionné le cerveau.' );
				return 'Cerveau sélectionné par pincement dans la galerie.';
			case 'hand-grab': {

				const pickup = await this.grabMolecule( hand );
				const { distance, angle } = await this.moveMolecule( hand, pickup );
				await wait( 600 );
				await this.pinch( hand, false );
				await demo.waitFor( () => pickup.molecule.done, 'Le niveau respiratoire n’a pas validé le dépôt.' );
				return `Molécule ${pickup.molecule.kind.symbole} déplacée de ${distance.toFixed( 2 )} m, orientée de ${angle.toFixed( 0 )}° et déposée dans sa destination.`;

			}
			case 'hand-loss': {

				const pickup = await this.grabMolecule( hand );
				await this.moveMolecule( hand, pickup );
				const { gameState } = demo.levels;
				const { correct, errors } = gameState;
				try {

					this.setTracking( hand, false );
					await demo.waitFor( () => ! this.state( hand )?.tracked && ! demo.interaction.isHeld( pickup.molecule.group ),
						'Le moteur n’a pas annulé la prise à la perte du suivi.' );
					if ( ! Array.from( demo.xr.presenter.session.inputSources ).includes( demo.device.hands[ hand ].inputSource ) ) {

						throw new Error( 'La source a été retirée pendant l’occultation articulaire.' );

					}
					await wait( 650 );

				} finally {

					demo.device.hands[ hand ].updatePinchValue( 0 );
					demo.view.setHandShape( hand, { pinch: 0 } );
					this.setTracking( hand, true );

				}
				await demo.waitFor( () => this.state( hand )?.tracked && this.state( hand )?.jointCount === JOINT_COUNT,
					'Les articulations n’ont pas été retrouvées après la perte de suivi.' );
				if ( correct !== gameState.correct || errors !== gameState.errors ) throw new Error( 'Le score a changé après l’annulation.' );
				return 'Prise annulée, score intact et 25 articulations retrouvées. La source IWER est restée connectée.';

			}

		}

	}

}
