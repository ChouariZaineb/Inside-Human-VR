import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createXRDiagnosticReport, detectXRRuntime } from '../core/XRDiagnostics.mjs';

test( 'le rapport distingue les valeurs absentes, le refus de prise en charge et les compteurs à zéro', () => {

	const missing = createXRDiagnosticReport();
	assert.equal( missing.xrAvailable, null );
	assert.equal( missing.immersiveVRSupported, null );
	assert.equal( missing.presentation, null );
	assert.equal( missing.lastSession, null );

	const report = createXRDiagnosticReport( { manager: {
		xrAvailable: true, immersiveVRSupported: false, supportStatus: 'resolved',
		connectedCount: 0, grantedFeatures: [], controllers: [],
		presentation: {
			firstFrameSubmitted: false, submittedFrames: 0, headTracked: false,
			activeViewCount: 1, views: [ { eye: 'left', x: 0, y: 9.5, width: 900.5, height: 600, drawable: true } ],
			callbackRateHz: NaN, cpuTransferMs: 0
		}
	} } );
	assert.equal( report.immersiveVRSupported, false );
	assert.equal( report.connectedCount, 0 );
	assert.deepEqual( report.grantedFeatures, [] );
	assert.equal( report.presentation.firstFrameSubmitted, false );
	assert.equal( report.presentation.headTracked, false );
	assert.equal( report.presentation.submittedFrames, 0 );
	assert.equal( report.presentation.callbackRateHz, null );
	assert.equal( report.presentation.cpuTransferMs, 0 );
	assert.deepEqual( report.presentation.views, [ { eye: 'left', x: 0, y: 9.5, width: 900.5, height: 600, drawable: true } ] );

} );

test( 'l’export borne les événements et écarte les données brutes, y compris dans la dernière session', () => {

	const personal = 'nom@example.org';
	const events = Array.from( { length: 24 }, () => ( { type: 'interrupt', reason: 'visibility' } ) );
	events.push( { type: 'error', stage: 'context-lost', name: 'InvalidStateError', message: personal, stack: personal } );
	const report = createXRDiagnosticReport( { manager: {
		url: `https://example.org/${personal}`, userAgent: personal, events,
		controllers: [ { handedness: 'left', profiles: [ 'generic-trigger', personal ], pose: { x: 1 }, id: personal } ],
		lastSession: { state: 'presenting', runtime: 'iwer', presentation: { submittedFrames: 3, pose: [ 1, 2, 3 ] }, id: personal }
	}, startupError: personal } );

	assert.equal( report.events.length, 20 );
	assert.deepEqual( report.events.at( -1 ), { type: 'error', stage: 'context-lost', reason: null, name: 'InvalidStateError' } );
	assert.deepEqual( report.controllers[ 0 ].profiles, [ 'generic-trigger' ] );
	assert.equal( report.lastSession.runtime, 'iwer' );
	assert.equal( report.lastSession.presentation.submittedFrames, 3 );
	const json = JSON.stringify( report );
	assert.doesNotMatch( json, /nom@example|"(?:url|userAgent|message|stack|pose|id)"/ );

} );

test( 'l’origine IWER exige une liaison connue et un remplacement inconnu reste indéterminé', () => {

	class XRSystem {}
	class XRSession {}
	const scope = { IWER: { XRSystem, XRSession } };
	assert.equal( detectXRRuntime( new XRSystem(), undefined, scope ), 'iwer' );
	assert.equal( detectXRRuntime( null, new XRSession(), scope ), 'iwer' );
	assert.equal( detectXRRuntime( new XRSystem(), {}, scope ), null );
	assert.equal( detectXRRuntime( { requestSession() {} }, undefined, scope ), null );

} );

test( 'le diagnostic des mains distingue l’octroi, la détection et la validité des articulations', () => {

	assert.equal( createXRDiagnosticReport().handTracking, null );
	const unavailable = createXRDiagnosticReport( { manager: {
		handTracking: { available: false, hands: [], interactions: [] }
	} } );
	assert.deepEqual( unavailable.handTracking, { available: false, hands: [], interactions: [] } );
	const report = createXRDiagnosticReport( { manager: {
		state: 'presenting',
		handTracking: { available: true, hands: [
			{ handedness: 'right', tracked: false, jointCount: 0, pinchDistance: NaN, pinching: null },
			{ handedness: 'left', tracked: true, jointCount: 25, pinchDistance: 0.017, pinching: true },
			{ handedness: 'none', tracked: true, jointCount: 25, pinchDistance: 0.015 },
		], interactions: [] }
	} } );
	assert.deepEqual( report.handTracking, {
		available: true,
		hands: [
			{ handedness: 'left', tracked: true, jointCount: 25, pinchDistance: 0.017, pinching: true },
			{ handedness: 'right', tracked: false, jointCount: 0, pinchDistance: null, pinching: null },
		],
		interactions: [],
	} );

} );

test( 'l’export des mains conserve les actions récentes sans poses brutes dans la dernière session', () => {

	const raw = 'nom@example.org';
	const handTracking = {
		available: true,
		hands: [ { handedness: 'left', tracked: true, jointCount: 26, pinchDistance: -1, jointTransforms: [ raw ] } ],
		interactions: [
			...Array.from( { length: 24 }, () => ( { handedness: 'right', type: 'select', objectName: raw } ) ),
			{ handedness: 'left', type: 'cancel', reason: 'tracking', objectName: raw },
			{ handedness: 'left', type: 'cancel', reason: raw },
			{ handedness: 'left', type: raw },
		],
	};
	const report = createXRDiagnosticReport( { manager: { lastSession: { handTracking } } } );
	const previous = report.lastSession.handTracking;
	assert.equal( previous.hands[ 0 ].jointCount, null );
	assert.equal( previous.hands[ 0 ].pinchDistance, null );
	assert.equal( previous.interactions.length, 20 );
	assert.deepEqual( previous.interactions.slice( -2 ), [
		{ handedness: 'left', type: 'cancel', reason: 'tracking' },
		{ handedness: 'left', type: 'cancel', reason: null },
	] );
	assert.doesNotMatch( JSON.stringify( report ), /nom@example|jointTransforms|objectName/ );

} );
