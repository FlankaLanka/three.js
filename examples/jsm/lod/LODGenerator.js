import {
	LOD,
	Mesh
} from 'three';
import { QEMSimplifier } from '../modifiers/QEMSimplifier.js';

/**
 * Error class for LOD generation failures.
 */
class LODGeneratorError extends Error {

	constructor( message, code, details = {} ) {

		super( message );
		this.name = 'LODGeneratorError';
		this.code = code;
		this.details = details;

	}

}

/**
 * Error codes for LOD generation.
 */
const ErrorCodes = {
	INVALID_GEOMETRY: 'INVALID_GEOMETRY',
	SIMPLIFICATION_FAILED: 'SIMPLIFICATION_FAILED',
	WORKER_ERROR: 'WORKER_ERROR',
	CANCELLED: 'CANCELLED',
	INVALID_CONFIG: 'INVALID_CONFIG'
};

/**
 * Default LOD level configurations.
 */
const DEFAULT_LEVELS = [
	{ ratio: 1.0, distance: 0 },
	{ ratio: 0.5, distance: 50 },
	{ ratio: 0.25, distance: 100 },
	{ ratio: 0.1, distance: 200 }
];

/**
 * High-level LOD generation utility for Three.js.
 *
 * Generates multiple Level of Detail (LOD) meshes from a single source mesh
 * using Quadric Error Metric simplification.
 *
 * ```js
 * const generator = new LODGenerator();
 * const lodObject = generator.generate( mesh, {
 *     levels: [
 *         { ratio: 1.0, distance: 0 },
 *         { ratio: 0.5, distance: 50 },
 *         { ratio: 0.2, distance: 100 }
 *     ]
 * } );
 * scene.add( lodObject );
 * ```
 *
 * @three_import import { LODGenerator } from 'three/addons/lod/LODGenerator.js';
 */
class LODGenerator {

	/**
	 * Creates a new LOD generator.
	 *
	 * @param {Object} options - Generator options
	 * @param {boolean} [options.workerEnabled=false] - Enable Web Worker processing
	 * @param {number} [options.workerCount] - Number of workers (defaults to hardware concurrency)
	 * @param {boolean} [options.cacheEnabled=false] - Enable geometry caching
	 */
	constructor( options = {} ) {

		this.simplifier = new QEMSimplifier();
		this.workerEnabled = options.workerEnabled ?? false;
		this.workerPool = null;
		this.cacheEnabled = options.cacheEnabled ?? false;
		this.cache = new WeakMap();
		this._cancelled = false;

		if ( this.workerEnabled && typeof Worker !== 'undefined' ) {

			this._initWorkerPool( options.workerCount );

		}

	}

	/**
	 * Generate a THREE.LOD object from a source mesh.
	 *
	 * @param {Mesh} mesh - Source mesh to generate LODs from
	 * @param {Object} config - Generation configuration
	 * @param {Array} [config.levels] - Array of { ratio, distance } objects
	 * @param {number} [config.hysteresis=0.05] - Hysteresis factor to prevent flickering
	 * @param {boolean} [config.preserveBoundary=true] - Preserve mesh boundaries
	 * @param {boolean} [config.preserveUVSeams=true] - Preserve UV seams
	 * @param {Function} [config.onProgress] - Progress callback (level, progress)
	 * @returns {LOD} The generated LOD object
	 */
	generate( mesh, config = {} ) {

		this._validateInput( mesh, config );

		const levels = config.levels ?? DEFAULT_LEVELS;
		const hysteresis = config.hysteresis ?? 0.05;
		const geometry = mesh.geometry;
		const material = mesh.material;

		// Create LOD object
		const lod = new LOD();
		lod.name = mesh.name ? `${mesh.name}_LOD` : 'LOD';

		// Copy transform
		lod.position.copy( mesh.position );
		lod.rotation.copy( mesh.rotation );
		lod.scale.copy( mesh.scale );
		lod.quaternion.copy( mesh.quaternion );

		// Generate each level
		for ( let i = 0; i < levels.length; i ++ ) {

			const level = levels[ i ];
			let levelGeometry;

			if ( level.ratio >= 1.0 ) {

				// Use original geometry for LOD0
				levelGeometry = geometry.clone();

			} else {

				// Simplify geometry
				levelGeometry = this.simplifier.simplify( geometry, {
					ratio: level.ratio,
					preserveBoundary: config.preserveBoundary ?? true,
					preserveUVSeams: config.preserveUVSeams ?? true
				} );

			}

			const levelMesh = new Mesh( levelGeometry, material );
			levelMesh.name = `LOD${i}`;
			levelMesh.castShadow = mesh.castShadow;
			levelMesh.receiveShadow = mesh.receiveShadow;

			lod.addLevel( levelMesh, level.distance, hysteresis );

			if ( config.onProgress ) {

				config.onProgress( i, 1.0 );

			}

		}

		return lod;

	}

	/**
	 * Generate a THREE.LOD object asynchronously.
	 * Uses Web Workers if enabled, otherwise runs synchronously.
	 *
	 * @param {Mesh} mesh - Source mesh to generate LODs from
	 * @param {Object} config - Generation configuration (same as generate)
	 * @returns {Promise<LOD>} Promise resolving to the generated LOD object
	 */
	async generateAsync( mesh, config = {} ) {

		this._cancelled = false;

		if ( this.workerEnabled && this.workerPool ) {

			return this._generateWithWorker( mesh, config );

		}

		// Run synchronously but wrapped in a promise
		return new Promise( ( resolve, reject ) => {

			try {

				const lod = this.generate( mesh, config );
				resolve( lod );

			} catch ( error ) {

				reject( error );

			}

		} );

	}

	/**
	 * Generate simplified geometries without creating a LOD object.
	 *
	 * @param {BufferGeometry} geometry - Source geometry
	 * @param {Object} config - Generation configuration
	 * @param {Array} [config.levels] - Array of { ratio } objects
	 * @returns {Array<BufferGeometry>} Array of simplified geometries
	 */
	generateGeometries( geometry, config = {} ) {

		const levels = config.levels ?? [
			{ ratio: 1.0 },
			{ ratio: 0.5 },
			{ ratio: 0.25 },
			{ ratio: 0.1 }
		];

		return levels.map( level => {

			if ( level.ratio >= 1.0 ) {

				return geometry.clone();

			}

			return this.simplifier.simplify( geometry, {
				ratio: level.ratio,
				preserveBoundary: config.preserveBoundary ?? true,
				preserveUVSeams: config.preserveUVSeams ?? true
			} );

		} );

	}

	/**
	 * Cancel an ongoing async generation.
	 */
	cancel() {

		this._cancelled = true;

		if ( this.workerPool ) {

			this.workerPool.cancelAll();

		}

	}

	/**
	 * Dispose of resources and terminate workers.
	 */
	dispose() {

		if ( this.workerPool ) {

			this.workerPool.terminate();
			this.workerPool = null;

		}

		this.cache = new WeakMap();
		this.simplifier.dispose();

	}

	/**
	 * Dispose a generated LOD object and its geometries.
	 *
	 * @param {LOD} lod - The LOD object to dispose
	 * @param {boolean} [disposeOriginal=false] - Whether to dispose LOD0 geometry
	 */
	static disposeLOD( lod, disposeOriginal = false ) {

		for ( let i = 0; i < lod.levels.length; i ++ ) {

			const level = lod.levels[ i ];

			// Skip original geometry if requested
			if ( i === 0 && ! disposeOriginal ) continue;

			if ( level.object && level.object.geometry ) {

				level.object.geometry.dispose();

			}

		}

	}

	_validateInput( mesh, config ) {

		// Check mesh
		if ( ! mesh || ! mesh.isMesh ) {

			throw new LODGeneratorError(
				'Input must be a THREE.Mesh',
				ErrorCodes.INVALID_GEOMETRY
			);

		}

		// Check geometry
		const geometry = mesh.geometry;

		if ( ! geometry || ! geometry.isBufferGeometry ) {

			throw new LODGeneratorError(
				'Mesh must have a BufferGeometry',
				ErrorCodes.INVALID_GEOMETRY
			);

		}

		if ( ! geometry.getAttribute( 'position' ) ) {

			throw new LODGeneratorError(
				'Geometry must have position attribute',
				ErrorCodes.INVALID_GEOMETRY
			);

		}

		// Check config
		if ( config.levels ) {

			for ( const level of config.levels ) {

				if ( level.ratio < 0 || level.ratio > 1 ) {

					throw new LODGeneratorError(
						`Invalid ratio ${level.ratio}. Must be between 0 and 1.`,
						ErrorCodes.INVALID_CONFIG,
						{ level }
					);

				}

				if ( level.distance !== undefined && level.distance < 0 ) {

					throw new LODGeneratorError(
						`Invalid distance ${level.distance}. Must be >= 0.`,
						ErrorCodes.INVALID_CONFIG,
						{ level }
					);

				}

			}

		}

	}

	_initWorkerPool( workerCount ) {

		// Worker implementation would go here
		// For now, we'll use synchronous fallback
		console.warn( 'LODGenerator: Web Worker support not yet implemented, using synchronous generation.' );

	}

	async _generateWithWorker( mesh, config ) {

		// Fallback to synchronous for now
		return this.generate( mesh, config );

	}

	_serializeGeometry( geometry ) {

		const data = {
			attributes: {},
			index: null
		};

		for ( const name in geometry.attributes ) {

			const attr = geometry.attributes[ name ];
			data.attributes[ name ] = {
				array: Array.from( attr.array ),
				itemSize: attr.itemSize,
				normalized: attr.normalized
			};

		}

		if ( geometry.index ) {

			data.index = Array.from( geometry.index.array );

		}

		return data;

	}

}

export { LODGenerator, LODGeneratorError, ErrorCodes, DEFAULT_LEVELS };

