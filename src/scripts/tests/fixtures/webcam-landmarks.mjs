/** Repères image de test, exprimés dans une base de paume sans unité. */
const LANDMARKS = [
	[ 0, 0 ],
	[ - 0.19, - 0.27 ], [ - 0.4, - 0.52 ], [ - 0.59, - 0.72 ], [ 0, 0 ],
	[ - 0.31, - 0.85 ], [ - 0.33, - 1.16 ], [ - 0.33, - 1.43 ], [ - 0.33, - 1.69 ],
	[ 0, - 1 ], [ 0, - 1.33 ], [ 0, - 1.57 ], [ 0, - 1.79 ],
	[ 0.24, - 0.88 ], [ 0.24, - 1.19 ], [ 0.24, - 1.40 ], [ 0.24, - 1.62 ],
	[ 0.43, - 0.68 ], [ 0.43, - 0.98 ], [ 0.43, - 1.18 ], [ 0.43, - 1.32 ]
];

export function webcamHand( { x = 0.5, y = 0.7, size = 0.13, pinchRatio = 0.75, aspect = 1, roll = 0 } = {} ) {

	const cosine = Math.cos( roll );
	const sine = Math.sin( roll );
	return LANDMARKS.map( ( [ px, py ], index ) => {

		if ( index === 4 ) [ px, py ] = [ LANDMARKS[ 8 ][ 0 ] - pinchRatio, LANDMARKS[ 8 ][ 1 ] ];
		return {
			x: x + size * ( px * cosine - py * sine ) / aspect,
			y: y + size * ( px * sine + py * cosine ),
			z: 0
		};

	} );

}
