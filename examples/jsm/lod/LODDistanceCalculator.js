import { Box3, Vector3 } from 'three';

const _box = new Box3();
const _size = new Vector3();

/**
 * Preset configurations for LOD distance calculation.
 */
const LOD_PRESETS = {
	performance: {
		screenCoverage: [ 0.3, 0.1, 0.03, 0.01 ],
		description: 'Aggressive LOD switching for maximum performance'
	},
	balanced: {
		screenCoverage: [ 0.5, 0.2, 0.1, 0.05 ],
		description: 'Balanced quality and performance'
	},
	quality: {
		screenCoverage: [ 0.7, 0.4, 0.2, 0.1 ],
		description: 'Higher quality with later LOD transitions'
	}
};

/**
 * Utility class for calculating optimal LOD distances based on
 * screen coverage and camera parameters.
 *
 * ```js
 * const calculator = new LODDistanceCalculator( camera );
 * const distances = calculator.calculateDistances( mesh, { preset: 'balanced' } );
 * calculator.applyDistances( lodObject, distances );
 * ```
 *
 * @three_import import { LODDistanceCalculator } from 'three/addons/lod/LODDistanceCalculator.js';
 */
class LODDistanceCalculator {

	/**
	 * Creates a new LOD distance calculator.
	 *
	 * @param {Camera} camera - The camera used for rendering
	 */
	constructor( camera ) {

		this.camera = camera;

	}

	/**
	 * Calculate optimal distances for LOD levels based on screen coverage.
	 *
	 * @param {Mesh|Object3D} object - The object to calculate distances for
	 * @param {Object} options - Calculation options
	 * @param {Array<number>} [options.screenCoverage] - Target screen coverage for each level (0-1)
	 * @param {string} [options.preset] - Use a preset ('performance', 'balanced', 'quality')
	 * @param {number} [options.minDistance=0] - Minimum distance for any LOD level
	 * @param {number} [options.maxDistance=Infinity] - Maximum distance for any LOD level
	 * @returns {Array<number>} Array of distance values for each LOD level
	 */
	calculateDistances( object, options = {} ) {

		// Get screen coverage targets
		let screenCoverage = options.screenCoverage;

		if ( ! screenCoverage && options.preset ) {

			const preset = LOD_PRESETS[ options.preset ];

			if ( preset ) {

				screenCoverage = preset.screenCoverage;

			}

		}

		if ( ! screenCoverage ) {

			screenCoverage = LOD_PRESETS.balanced.screenCoverage;

		}

		// Get object size
		const worldRadius = this._getObjectRadius( object );

		// Calculate distances for each coverage target
		const distances = [ 0 ]; // LOD0 always at distance 0

		for ( const coverage of screenCoverage ) {

			const distance = this._calculateDistance( worldRadius, coverage );
			// Ensure distances are monotonically increasing
			distances.push( Math.max( distance, distances[ distances.length - 1 ] + 1 ) );

		}

		// Apply min/max constraints
		const minDistance = options.minDistance ?? 0;
		const maxDistance = options.maxDistance ?? Infinity;

		for ( let i = 1; i < distances.length; i ++ ) {

			distances[ i ] = Math.max( distances[ i ], minDistance );
			distances[ i ] = Math.min( distances[ i ], maxDistance );

		}

		return distances;

	}

	/**
	 * Apply calculated distances to a LOD object.
	 *
	 * @param {LOD} lod - The LOD object to update
	 * @param {Array<number>} distances - Array of distance values
	 */
	applyDistances( lod, distances ) {

		const levels = lod.levels;

		for ( let i = 0; i < levels.length && i < distances.length; i ++ ) {

			levels[ i ].distance = distances[ i ];

		}

	}

	/**
	 * Calculate distances and apply them to a LOD object in one call.
	 *
	 * @param {LOD} lod - The LOD object to update
	 * @param {Object} options - Calculation options (same as calculateDistances)
	 */
	autoAssign( lod, options = {} ) {

		// Use the first level's object for size calculation
		const object = lod.levels[ 0 ]?.object;

		if ( ! object ) {

			console.warn( 'LODDistanceCalculator: LOD has no levels' );
			return;

		}

		const distances = this.calculateDistances( object, {
			...options,
			// Generate enough distances for all levels
			screenCoverage: options.screenCoverage || this._generateCoverageArray( lod.levels.length - 1, options.preset )
		} );

		this.applyDistances( lod, distances );

	}

	/**
	 * Get available preset names.
	 *
	 * @returns {Array<string>} Array of preset names
	 */
	getPresetNames() {

		return Object.keys( LOD_PRESETS );

	}

	/**
	 * Get a preset configuration by name.
	 *
	 * @param {string} name - Preset name
	 * @returns {Object|null} Preset configuration or null if not found
	 */
	getPreset( name ) {

		return LOD_PRESETS[ name ] ?? null;

	}

	/**
	 * Calculate the screen coverage of an object at a given distance.
	 *
	 * @param {Mesh|Object3D} object - The object
	 * @param {number} distance - Distance from camera
	 * @returns {number} Screen coverage (0-1)
	 */
	getScreenCoverage( object, distance ) {

		const worldRadius = this._getObjectRadius( object );
		return this._calculateScreenCoverage( worldRadius, distance );

	}

	_getObjectRadius( object ) {

		// Try to get bounding sphere from geometry
		if ( object.geometry ) {

			if ( ! object.geometry.boundingSphere ) {

				object.geometry.computeBoundingSphere();

			}

			const radius = object.geometry.boundingSphere.radius;
			const scale = Math.max(
				Math.abs( object.scale.x ),
				Math.abs( object.scale.y ),
				Math.abs( object.scale.z )
			);

			return radius * scale;

		}

		// Fallback: compute bounding box
		_box.setFromObject( object );
		_box.getSize( _size );

		return Math.max( _size.x, _size.y, _size.z ) / 2;

	}

	_calculateDistance( objectRadius, screenCoverage ) {

		const camera = this.camera;

		if ( camera.isPerspectiveCamera ) {

			// For perspective camera:
			// screenCoverage = objectRadius / (distance * tan(fov/2))
			// distance = objectRadius / (screenCoverage * tan(fov/2))
			const fovRadians = camera.fov * Math.PI / 180;
			const halfFovTan = Math.tan( fovRadians / 2 );

			return objectRadius / ( screenCoverage * halfFovTan );

		} else if ( camera.isOrthographicCamera ) {

			// For orthographic camera:
			// Use camera height as reference
			const cameraHeight = camera.top - camera.bottom;

			return objectRadius / ( cameraHeight * screenCoverage * 0.5 );

		}

		// Fallback for unknown camera types
		return objectRadius / screenCoverage;

	}

	_calculateScreenCoverage( objectRadius, distance ) {

		const camera = this.camera;

		if ( camera.isPerspectiveCamera ) {

			const fovRadians = camera.fov * Math.PI / 180;
			const halfFovTan = Math.tan( fovRadians / 2 );

			return objectRadius / ( distance * halfFovTan );

		} else if ( camera.isOrthographicCamera ) {

			const cameraHeight = camera.top - camera.bottom;

			return ( objectRadius * 2 ) / cameraHeight;

		}

		return objectRadius / distance;

	}

	_generateCoverageArray( count, presetName ) {

		const preset = LOD_PRESETS[ presetName ] ?? LOD_PRESETS.balanced;

		// If we need more levels than the preset provides, interpolate
		if ( count <= preset.screenCoverage.length ) {

			return preset.screenCoverage.slice( 0, count );

		}

		// Generate additional coverage values
		const result = [ ...preset.screenCoverage ];
		const lastValue = result[ result.length - 1 ];

		while ( result.length < count ) {

			// Each additional level is half the previous coverage
			result.push( lastValue * Math.pow( 0.5, result.length - preset.screenCoverage.length + 1 ) );

		}

		return result;

	}

}

export { LODDistanceCalculator, LOD_PRESETS };

