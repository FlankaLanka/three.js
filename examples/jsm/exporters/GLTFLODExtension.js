/**
 * MSFT_lod extension for GLTFExporter.
 *
 * This extension exports THREE.LOD objects using the MSFT_lod glTF extension,
 * which allows storing multiple levels of detail in a single glTF file.
 *
 * ```js
 * import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
 * import { GLTFLODExtension } from 'three/addons/exporters/GLTFLODExtension.js';
 *
 * const exporter = new GLTFExporter();
 * exporter.register( writer => new GLTFLODExtension( writer ) );
 *
 * const gltf = await exporter.parseAsync( scene );
 * ```
 *
 * @three_import import { GLTFLODExtension } from 'three/addons/exporters/GLTFLODExtension.js';
 */
class GLTFLODExtension {

	/**
	 * Creates a new MSFT_lod extension instance.
	 *
	 * @param {GLTFWriter} writer - The GLTFWriter instance
	 */
	constructor( writer ) {

		this.writer = writer;
		this.name = 'MSFT_lod';

		// Track LOD objects and their node indices
		this.lodObjects = new Map();
		this.nodeIndexMap = new Map();

	}

	/**
	 * Called when processing a node. Identifies LOD objects for later processing.
	 *
	 * @param {Object3D} object - The object being processed
	 * @param {Object} nodeDef - The node definition being built
	 */
	writeNode( object, nodeDef ) {

		if ( ! object.isLOD ) return;

		// Store LOD object for post-processing
		this.lodObjects.set( object, {
			nodeDef: nodeDef,
			levels: object.levels.slice()
		} );

	}

	/**
	 * Called after all nodes have been processed.
	 * Adds MSFT_lod extension data to LOD nodes.
	 *
	 * @param {Object3D|Array} input - The root object(s) being exported
	 */
	afterParse( input ) {

		if ( this.lodObjects.size === 0 ) return;

		const writer = this.writer;
		const json = writer.json;

		// Build map of objects to node indices
		this._buildNodeIndexMap( json.nodes );

		// Process each LOD object
		for ( const [ lodObject, data ] of this.lodObjects ) {

			const { nodeDef, levels } = data;

			if ( levels.length <= 1 ) continue;

			// Get node indices for LOD levels (excluding LOD0)
			const lodIds = [];
			const screenCoverage = [];

			for ( let i = 1; i < levels.length; i ++ ) {

				const levelObject = levels[ i ].object;
				const nodeIndex = this._findNodeIndex( levelObject );

				if ( nodeIndex !== - 1 ) {

					lodIds.push( nodeIndex );

					// Calculate screen coverage from distance
					const coverage = this._estimateScreenCoverage(
						levels[ i ].distance,
						levels[ 0 ].distance || 1
					);
					screenCoverage.push( coverage );

				}

			}

			if ( lodIds.length > 0 ) {

				// Add MSFT_lod extension to node
				nodeDef.extensions = nodeDef.extensions || {};
				nodeDef.extensions[ this.name ] = { ids: lodIds };

				// Add screen coverage as extras (optional but useful)
				nodeDef.extras = nodeDef.extras || {};
				nodeDef.extras.MSFT_screencoverage = screenCoverage;

				// Mark extension as used
				writer.extensionsUsed[ this.name ] = true;

			}

		}

	}

	_buildNodeIndexMap( nodes ) {

		if ( ! nodes ) return;

		for ( let i = 0; i < nodes.length; i ++ ) {

			const node = nodes[ i ];

			if ( node.extras && node.extras._objectUUID ) {

				this.nodeIndexMap.set( node.extras._objectUUID, i );

			}

		}

	}

	_findNodeIndex( object ) {

		// Try to find by UUID
		if ( this.nodeIndexMap.has( object.uuid ) ) {

			return this.nodeIndexMap.get( object.uuid );

		}

		// Fallback: search through nodes by name
		const json = this.writer.json;

		if ( ! json.nodes ) return - 1;

		for ( let i = 0; i < json.nodes.length; i ++ ) {

			const node = json.nodes[ i ];

			if ( node.name === object.name ) {

				return i;

			}

		}

		return - 1;

	}

	_estimateScreenCoverage( distance, baseDistance ) {

		if ( distance <= baseDistance ) return 1.0;

		// Inverse relationship: coverage decreases as distance increases
		// This is a simplified approximation
		return Math.max( 0.01, baseDistance / distance );

	}

}

export { GLTFLODExtension };

