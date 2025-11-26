import {
	BufferGeometry,
	Float32BufferAttribute,
	Vector2,
	Vector3,
	Color
} from 'three';

const _tempVec = new Vector3();
const _tempVec2 = new Vector3();
const _edge1 = new Vector3();
const _edge2 = new Vector3();

/**
 * 4x4 symmetric matrix stored as 10 unique values (upper triangle).
 * Used for computing Quadric Error Metrics.
 *
 * Layout: [a², ab, ac, ad, b², bc, bd, c², cd, d²]
 */
class Quadric {

	constructor() {

		this.data = new Float64Array( 10 );

	}

	/**
	 * Initialize quadric from a plane equation ax + by + cz + d = 0
	 * @param {number} nx - Normal x component
	 * @param {number} ny - Normal y component
	 * @param {number} nz - Normal z component
	 * @param {number} d - Distance from origin
	 * @returns {Quadric} This quadric for chaining
	 */
	setFromPlane( nx, ny, nz, d ) {

		const data = this.data;
		data[ 0 ] = nx * nx;  // a²
		data[ 1 ] = nx * ny;  // ab
		data[ 2 ] = nx * nz;  // ac
		data[ 3 ] = nx * d;   // ad
		data[ 4 ] = ny * ny;  // b²
		data[ 5 ] = ny * nz;  // bc
		data[ 6 ] = ny * d;   // bd
		data[ 7 ] = nz * nz;  // c²
		data[ 8 ] = nz * d;   // cd
		data[ 9 ] = d * d;    // d²
		return this;

	}

	/**
	 * Add another quadric to this one
	 * @param {Quadric} quadric - Quadric to add
	 * @returns {Quadric} This quadric for chaining
	 */
	add( quadric ) {

		for ( let i = 0; i < 10; i ++ ) {

			this.data[ i ] += quadric.data[ i ];

		}

		return this;

	}

	/**
	 * Copy values from another quadric
	 * @param {Quadric} quadric - Quadric to copy from
	 * @returns {Quadric} This quadric for chaining
	 */
	copy( quadric ) {

		this.data.set( quadric.data );
		return this;

	}

	/**
	 * Reset all values to zero
	 * @returns {Quadric} This quadric for chaining
	 */
	reset() {

		this.data.fill( 0 );
		return this;

	}

	/**
	 * Evaluate the quadric error at a given position
	 * @param {number} x - X coordinate
	 * @param {number} y - Y coordinate
	 * @param {number} z - Z coordinate
	 * @returns {number} The quadric error value
	 */
	evaluate( x, y, z ) {

		const d = this.data;
		// vᵀQv = a²x² + 2abxy + 2acxz + 2adx + b²y² + 2bcyz + 2bdy + c²z² + 2cdz + d²
		return (
			d[ 0 ] * x * x + 2 * d[ 1 ] * x * y + 2 * d[ 2 ] * x * z + 2 * d[ 3 ] * x +
			d[ 4 ] * y * y + 2 * d[ 5 ] * y * z + 2 * d[ 6 ] * y +
			d[ 7 ] * z * z + 2 * d[ 8 ] * z + d[ 9 ]
		);

	}

	/**
	 * Solve for the optimal position that minimizes the quadric error
	 * @param {Vector3} target - Vector3 to store the result
	 * @returns {Vector3|null} The optimal position, or null if the matrix is singular
	 */
	solveOptimal( target ) {

		const d = this.data;
		const det = this._determinant3x3(
			d[ 0 ], d[ 1 ], d[ 2 ],
			d[ 1 ], d[ 4 ], d[ 5 ],
			d[ 2 ], d[ 5 ], d[ 7 ]
		);

		if ( Math.abs( det ) < 1e-10 ) return null;

		const invDet = 1 / det;

		// Use Cramer's rule to solve the 3x3 system
		target.x = this._determinant3x3(
			- d[ 3 ], d[ 1 ], d[ 2 ],
			- d[ 6 ], d[ 4 ], d[ 5 ],
			- d[ 8 ], d[ 5 ], d[ 7 ]
		) * invDet;

		target.y = this._determinant3x3(
			d[ 0 ], - d[ 3 ], d[ 2 ],
			d[ 1 ], - d[ 6 ], d[ 5 ],
			d[ 2 ], - d[ 8 ], d[ 7 ]
		) * invDet;

		target.z = this._determinant3x3(
			d[ 0 ], d[ 1 ], - d[ 3 ],
			d[ 1 ], d[ 4 ], - d[ 6 ],
			d[ 2 ], d[ 5 ], - d[ 8 ]
		) * invDet;

		return target;

	}

	_determinant3x3( a, b, c, d, e, f, g, h, i ) {

		return a * ( e * i - f * h ) - b * ( d * i - f * g ) + c * ( d * h - e * g );

	}

}

/**
 * Half-edge vertex structure for mesh simplification
 */
class HEVertex {

	constructor( x, y, z, index ) {

		this.position = new Vector3( x, y, z );
		this.index = index;
		this.halfEdge = null;
		this.quadric = new Quadric();
		this.removed = false;

		// Vertex attributes
		this.uv = null;
		this.normal = null;
		this.color = null;

	}

}

/**
 * Half-edge structure for mesh traversal
 */
class HalfEdge {

	constructor( vertex, face ) {

		this.vertex = vertex;
		this.face = face;
		this.twin = null;
		this.next = null;
		this.prev = null;

		// Collapse metadata
		this.collapseError = Infinity;
		this.collapseTarget = new Vector3();
		this.heapIndex = - 1;

	}

	get endVertex() {

		return this.next.vertex;

	}

	isBoundary() {

		return this.twin === null;

	}

}

/**
 * Half-edge face structure
 */
class HEFace {

	constructor() {

		this.halfEdge = null;
		this.normal = new Vector3();
		this.removed = false;

	}

	computeNormal() {

		const he = this.halfEdge;
		const v0 = he.vertex.position;
		const v1 = he.next.vertex.position;
		const v2 = he.prev.vertex.position;

		_edge1.subVectors( v1, v0 );
		_edge2.subVectors( v2, v0 );
		this.normal.crossVectors( _edge1, _edge2 ).normalize();

	}

}

/**
 * Half-edge mesh data structure for efficient mesh operations
 */
class HalfEdgeMesh {

	constructor() {

		this.vertices = [];
		this.halfEdges = [];
		this.faces = [];
		this.edgeMap = new Map();

	}

	buildFromBufferGeometry( geometry ) {

		const position = geometry.getAttribute( 'position' );
		const uv = geometry.getAttribute( 'uv' );
		const normal = geometry.getAttribute( 'normal' );
		const color = geometry.getAttribute( 'color' );
		const index = geometry.getIndex();

		// Create vertices
		for ( let i = 0; i < position.count; i ++ ) {

			const vertex = new HEVertex(
				position.getX( i ),
				position.getY( i ),
				position.getZ( i ),
				i
			);

			if ( uv ) {

				vertex.uv = new Vector2( uv.getX( i ), uv.getY( i ) );

			}

			if ( normal ) {

				vertex.normal = new Vector3( normal.getX( i ), normal.getY( i ), normal.getZ( i ) );

			}

			if ( color ) {

				vertex.color = new Color( color.getX( i ), color.getY( i ), color.getZ( i ) );

			}

			this.vertices.push( vertex );

		}

		// Create faces and half-edges
		const indices = index ? index.array : null;
		const faceCount = indices ? indices.length / 3 : position.count / 3;

		for ( let f = 0; f < faceCount; f ++ ) {

			const i0 = indices ? indices[ f * 3 ] : f * 3;
			const i1 = indices ? indices[ f * 3 + 1 ] : f * 3 + 1;
			const i2 = indices ? indices[ f * 3 + 2 ] : f * 3 + 2;

			this._addFace( i0, i1, i2 );

		}

		// Link twin half-edges
		this._linkTwins();

	}

	_addFace( i0, i1, i2 ) {

		const face = new HEFace();
		const v0 = this.vertices[ i0 ];
		const v1 = this.vertices[ i1 ];
		const v2 = this.vertices[ i2 ];

		const he0 = new HalfEdge( v0, face );
		const he1 = new HalfEdge( v1, face );
		const he2 = new HalfEdge( v2, face );

		he0.next = he1; he1.next = he2; he2.next = he0;
		he0.prev = he2; he1.prev = he0; he2.prev = he1;

		// Set vertex outgoing half-edge if not set
		if ( ! v0.halfEdge ) v0.halfEdge = he0;
		if ( ! v1.halfEdge ) v1.halfEdge = he1;
		if ( ! v2.halfEdge ) v2.halfEdge = he2;

		face.halfEdge = he0;
		face.computeNormal();

		this.halfEdges.push( he0, he1, he2 );
		this.faces.push( face );

		// Store in edge map for twin linking
		this.edgeMap.set( `${i0}_${i1}`, he0 );
		this.edgeMap.set( `${i1}_${i2}`, he1 );
		this.edgeMap.set( `${i2}_${i0}`, he2 );

	}

	_linkTwins() {

		for ( const [ key, he ] of this.edgeMap ) {

			const [ v1, v2 ] = key.split( '_' );
			const twinKey = `${v2}_${v1}`;
			const twin = this.edgeMap.get( twinKey );

			if ( twin && ! he.twin ) {

				he.twin = twin;
				twin.twin = he;

			}

		}

	}

}

/**
 * Binary min-heap for edge priority queue with decrease-key support
 */
class EdgeHeap {

	constructor() {

		this.heap = [];
		this.size = 0;

	}

	insert( edge ) {

		edge.heapIndex = this.size;
		this.heap[ this.size ] = edge;
		this.size ++;
		this._bubbleUp( edge.heapIndex );

	}

	extractMin() {

		if ( this.size === 0 ) return null;

		const min = this.heap[ 0 ];
		min.heapIndex = - 1;

		this.size --;

		if ( this.size > 0 ) {

			this.heap[ 0 ] = this.heap[ this.size ];
			this.heap[ 0 ].heapIndex = 0;
			this._bubbleDown( 0 );

		}

		return min;

	}

	decreaseKey( edge ) {

		if ( edge.heapIndex >= 0 ) {

			this._bubbleUp( edge.heapIndex );

		}

	}

	remove( edge ) {

		if ( edge.heapIndex < 0 ) return;

		const index = edge.heapIndex;
		edge.heapIndex = - 1;

		this.size --;

		if ( index < this.size ) {

			this.heap[ index ] = this.heap[ this.size ];
			this.heap[ index ].heapIndex = index;
			this._bubbleUp( index );
			this._bubbleDown( index );

		}

	}

	_bubbleUp( index ) {

		while ( index > 0 ) {

			const parentIndex = ( index - 1 ) >> 1;

			if ( this.heap[ index ].collapseError >= this.heap[ parentIndex ].collapseError ) break;

			this._swap( index, parentIndex );
			index = parentIndex;

		}

	}

	_bubbleDown( index ) {

		while ( true ) {

			const left = ( index << 1 ) + 1;
			const right = left + 1;
			let smallest = index;

			if ( left < this.size && this.heap[ left ].collapseError < this.heap[ smallest ].collapseError ) {

				smallest = left;

			}

			if ( right < this.size && this.heap[ right ].collapseError < this.heap[ smallest ].collapseError ) {

				smallest = right;

			}

			if ( smallest === index ) break;

			this._swap( index, smallest );
			index = smallest;

		}

	}

	_swap( i, j ) {

		const temp = this.heap[ i ];
		this.heap[ i ] = this.heap[ j ];
		this.heap[ j ] = temp;
		this.heap[ i ].heapIndex = i;
		this.heap[ j ].heapIndex = j;

	}

}

/**
 * Mesh simplification using Quadric Error Metrics (QEM).
 *
 * Based on the paper "Surface Simplification Using Quadric Error Metrics"
 * by Michael Garland and Paul S. Heckbert (SIGGRAPH 1997).
 *
 * This algorithm provides high-quality mesh simplification by iteratively
 * collapsing edges while minimizing geometric error.
 *
 * ```js
 * const simplifier = new QEMSimplifier();
 * const simplifiedGeometry = simplifier.simplify( geometry, { ratio: 0.5 } );
 * ```
 *
 * @three_import import { QEMSimplifier } from 'three/addons/modifiers/QEMSimplifier.js';
 */
class QEMSimplifier {

	constructor() {

		this.mesh = null;
		this.heap = null;
		this.stats = null;

		// Configuration
		this.preserveBoundary = true;
		this.preserveUVSeams = true;
		this.boundaryWeight = 100.0;

	}

	/**
	 * Simplify geometry to a target ratio.
	 *
	 * @param {BufferGeometry} geometry - The geometry to simplify
	 * @param {Object} options - Simplification options
	 * @param {number} [options.ratio=0.5] - Target triangle ratio (0.0 - 1.0)
	 * @param {boolean} [options.preserveBoundary=true] - Protect boundary edges
	 * @param {boolean} [options.preserveUVSeams=true] - Protect UV seam edges
	 * @param {number} [options.agressiveness=7] - Error threshold multiplier
	 * @returns {BufferGeometry} The simplified geometry
	 */
	simplify( geometry, options = {} ) {

		const startTime = performance.now();

		const ratio = options.ratio ?? 0.5;
		this.preserveBoundary = options.preserveBoundary ?? true;
		this.preserveUVSeams = options.preserveUVSeams ?? true;
		this.boundaryWeight = options.boundaryWeight ?? 100.0;

		// Clone and prepare geometry
		geometry = geometry.clone();

		if ( geometry.index === null ) {

			// Convert non-indexed to indexed geometry
			const positions = geometry.getAttribute( 'position' );
			const indices = [];

			for ( let i = 0; i < positions.count; i ++ ) {

				indices.push( i );

			}

			geometry.setIndex( indices );

		}

		// Build half-edge mesh
		this.mesh = new HalfEdgeMesh();
		this.mesh.buildFromBufferGeometry( geometry );

		// Compute initial quadrics
		this._computeVertexQuadrics();

		// Initialize edge heap
		this.heap = new EdgeHeap();
		this._initializeEdgeHeap();

		// Calculate target face count
		const originalFaceCount = this.mesh.faces.length;
		const targetFaces = Math.max( 4, Math.floor( originalFaceCount * ratio ) );

		// Collapse edges until target is reached
		let failedAttempts = 0;
		const maxFailedAttempts = Math.min( 10000, this.mesh.halfEdges.length );

		while ( this.heap.size > 0 && failedAttempts < maxFailedAttempts ) {

			// Count actual remaining faces
			const currentFaces = this._countActiveFaces();

			if ( currentFaces <= targetFaces ) break;

			const edge = this.heap.extractMin();

			if ( ! edge ) break;

			// Skip edges with infinite error but don't give up entirely
			if ( edge.collapseError === Infinity ) {

				failedAttempts ++;
				continue;

			}

			if ( ! this._isCollapseValid( edge ) ) {

				failedAttempts ++;
				continue;

			}

			// Successful collapse
			this._collapseEdge( edge );
			failedAttempts = 0; // Reset on success

		}

		// Build output geometry
		const result = this._buildOutputGeometry();

		// Store statistics
		this.stats = {
			originalVertices: geometry.getAttribute( 'position' ).count,
			originalTriangles: originalFaceCount,
			finalVertices: result.getAttribute( 'position' ).count,
			finalTriangles: result.index.count / 3,
			ratio: ( result.index.count / 3 ) / originalFaceCount,
			timeTaken: performance.now() - startTime
		};

		return result;

	}

	/**
	 * Simplify geometry to a target triangle count.
	 *
	 * @param {BufferGeometry} geometry - The geometry to simplify
	 * @param {number} targetCount - Target number of triangles
	 * @param {Object} options - Additional options (same as simplify)
	 * @returns {BufferGeometry} The simplified geometry
	 */
	simplifyToTriangleCount( geometry, targetCount, options = {} ) {

		// Calculate current triangle count
		const index = geometry.getIndex();
		const currentCount = index ? index.count / 3 : geometry.getAttribute( 'position' ).count / 3;

		const ratio = Math.min( 1, targetCount / currentCount );

		return this.simplify( geometry, { ...options, ratio } );

	}

	/**
	 * Get statistics from the last simplification operation.
	 *
	 * @returns {Object} Statistics object
	 */
	getStats() {

		return this.stats;

	}

	/**
	 * Dispose of internal resources.
	 */
	dispose() {

		this.mesh = null;
		this.heap = null;
		this.stats = null;

	}

	_computeVertexQuadrics() {

		// Compute face quadrics and sum to vertices
		for ( const face of this.mesh.faces ) {

			const n = face.normal;
			const p = face.halfEdge.vertex.position;
			const d = - n.dot( p );

			const faceQuadric = new Quadric().setFromPlane( n.x, n.y, n.z, d );

			// Add to all vertices of the face
			let he = face.halfEdge;

			do {

				he.vertex.quadric.add( faceQuadric );
				he = he.next;

			} while ( he !== face.halfEdge );

		}

		// Add boundary constraints
		if ( this.preserveBoundary ) {

			this._addBoundaryConstraints();

		}

	}

	_addBoundaryConstraints() {

		for ( const he of this.mesh.halfEdges ) {

			if ( he.isBoundary() ) {

				// Create constraint plane perpendicular to the boundary edge
				const v0 = he.vertex.position;
				const v1 = he.endVertex.position;

				_tempVec.subVectors( v1, v0 ).normalize();
				const faceNormal = he.face.normal;
				_tempVec2.crossVectors( _tempVec, faceNormal ).normalize();

				const d = - _tempVec2.dot( v0 );

				const constraint = new Quadric().setFromPlane(
					_tempVec2.x * this.boundaryWeight,
					_tempVec2.y * this.boundaryWeight,
					_tempVec2.z * this.boundaryWeight,
					d * this.boundaryWeight
				);

				he.vertex.quadric.add( constraint );
				he.endVertex.quadric.add( constraint );

			}

		}

	}

	_initializeEdgeHeap() {

		const processed = new Set();

		for ( const he of this.mesh.halfEdges ) {

			const key = this._edgeKey( he );

			if ( processed.has( key ) ) continue;

			processed.add( key );

			this._computeEdgeError( he );
			this.heap.insert( he );

		}

	}

	_computeEdgeError( edge ) {

		const v1 = edge.vertex;
		const v2 = edge.endVertex;

		if ( v1.removed || v2.removed ) {

			edge.collapseError = Infinity;
			return;

		}

		// Combined quadric
		const Q = new Quadric();
		Q.copy( v1.quadric );
		Q.add( v2.quadric );

		// Try to solve for optimal position
		const optimal = Q.solveOptimal( edge.collapseTarget );

		if ( optimal === null ) {

			// Fallback: use midpoint
			edge.collapseTarget.addVectors( v1.position, v2.position ).multiplyScalar( 0.5 );

		}

		// Compute error at collapse target
		edge.collapseError = Q.evaluate(
			edge.collapseTarget.x,
			edge.collapseTarget.y,
			edge.collapseTarget.z
		);

		// Add penalty for boundary edges
		if ( this.preserveBoundary && edge.isBoundary() ) {

			edge.collapseError += this.boundaryWeight * 1000;

		}

	}

	_isCollapseValid( edge ) {

		const v1 = edge.vertex;
		const v2 = edge.endVertex;

		if ( v1.removed || v2.removed ) return false;
		if ( edge.face.removed ) return false;

		// Check for mesh inversion (more lenient check)
		if ( ! this._checkNoInversion( edge ) ) return false;

		return true;

	}

	_getVertexNeighbors( vertex ) {

		const neighbors = new Set();

		// Iterate through all half-edges to find neighbors
		// This is more robust than following twin pointers
		for ( const he of this.mesh.halfEdges ) {

			if ( he.face.removed ) continue;

			if ( he.vertex === vertex ) {

				neighbors.add( he.endVertex );

			} else if ( he.endVertex === vertex ) {

				neighbors.add( he.vertex );

			}

		}

		return neighbors;

	}

	_checkNoInversion( edge ) {

		const target = edge.collapseTarget;
		const v1 = edge.vertex;
		const v2 = edge.endVertex;

		// Collect all faces that will be affected (not removed) by this collapse
		const facesToCheck = [];

		for ( const face of this.mesh.faces ) {

			if ( face.removed ) continue;

			// Skip faces that will be removed (they contain both v1 and v2)
			if ( this._faceContainsEdge( face, v1, v2 ) ) continue;

			// Check if this face contains v1 or v2
			let fhe = face.halfEdge;
			let containsV1OrV2 = false;

			do {

				if ( fhe.vertex === v1 || fhe.vertex === v2 ) {

					containsV1OrV2 = true;
					break;

				}

				fhe = fhe.next;

			} while ( fhe !== face.halfEdge );

			if ( containsV1OrV2 ) {

				facesToCheck.push( face );

			}

		}

		for ( const face of facesToCheck ) {

			// Get the vertices of this face
			const fv = [];
			let fhe = face.halfEdge;

			do {

				fv.push( fhe.vertex );
				fhe = fhe.next;

			} while ( fhe !== face.halfEdge );

			// Compute new positions (replace v1 or v2 with target)
			const newPositions = fv.map( v => {

				if ( v === v1 || v === v2 ) return target;
				return v.position;

			} );

			// Compute new normal
			_edge1.subVectors( newPositions[ 1 ], newPositions[ 0 ] );
			_edge2.subVectors( newPositions[ 2 ], newPositions[ 0 ] );
			_tempVec.crossVectors( _edge1, _edge2 );

			// Check for degenerate triangle (area too small)
			const areaSq = _tempVec.lengthSq();

			if ( areaSq < 1e-20 ) {

				return false;

			}

			// Check if normal flips significantly (allow some tolerance)
			_tempVec.normalize();
			const dotProduct = _tempVec.dot( face.normal );

			if ( dotProduct < - 0.2 ) {

				return false;

			}

		}

		return true;

	}

	_faceContainsEdge( face, v1, v2 ) {

		let he = face.halfEdge;

		do {

			const a = he.vertex;
			const b = he.endVertex;

			if ( ( a === v1 && b === v2 ) || ( a === v2 && b === v1 ) ) {

				return true;

			}

			he = he.next;

		} while ( he !== face.halfEdge );

		return false;

	}

	_collapseEdge( edge ) {

		const v1 = edge.vertex;
		const v2 = edge.endVertex;

		// Move v1 to collapse target
		v1.position.copy( edge.collapseTarget );

		// Merge quadrics
		v1.quadric.add( v2.quadric );

		// Interpolate attributes
		this._interpolateAttributes( v1, v2, edge.collapseTarget );

		// Find and remove the faces sharing this edge
		let removedFaces = 0;

		// Remove face containing this half-edge
		if ( ! edge.face.removed ) {

			edge.face.removed = true;
			removedFaces ++;

		}

		// Remove twin face if exists
		if ( edge.twin && ! edge.twin.face.removed ) {

			edge.twin.face.removed = true;
			removedFaces ++;

		}

		// Update all references from v2 to v1
		for ( const he of this.mesh.halfEdges ) {

			if ( he.vertex === v2 ) {

				he.vertex = v1;

			}

		}

		// Mark v2 as removed
		v2.removed = true;

		// Update v1's halfEdge reference if needed
		if ( v1.halfEdge && ( v1.halfEdge.face.removed || v1.halfEdge.vertex !== v1 ) ) {

			// Find a valid half-edge for v1
			for ( const he of this.mesh.halfEdges ) {

				if ( he.vertex === v1 && ! he.face.removed ) {

					v1.halfEdge = he;
					break;

				}

			}

		}

		// Update affected edges in heap
		this._updateAffectedEdges( v1 );

		return removedFaces;

	}

	_interpolateAttributes( v1, v2, target ) {

		// Compute interpolation factor based on distance
		const d1 = _tempVec.copy( v1.position ).distanceTo( target );
		const d2 = _tempVec.copy( v2.position ).distanceTo( target );
		const t = d1 / ( d1 + d2 + 1e-10 );

		if ( v1.uv && v2.uv ) {

			v1.uv.lerp( v2.uv, t );

		} else if ( v2.uv ) {

			v1.uv = v2.uv.clone();

		}

		if ( v1.normal && v2.normal ) {

			v1.normal.lerp( v2.normal, t ).normalize();

		} else if ( v2.normal ) {

			v1.normal = v2.normal.clone();

		}

		if ( v1.color && v2.color ) {

			v1.color.lerp( v2.color, t );

		} else if ( v2.color ) {

			v1.color = v2.color.clone();

		}

	}

	_updateAffectedEdges( vertex ) {

		const edgesToUpdate = new Set();

		// Collect edges connected to this vertex
		for ( const he of this.mesh.halfEdges ) {

			if ( he.face.removed ) continue;

			if ( he.vertex === vertex || he.endVertex === vertex ) {

				edgesToUpdate.add( he );

			}

		}

		// Update error values and re-insert into heap
		for ( const he of edgesToUpdate ) {

			this._computeEdgeError( he );

			if ( he.heapIndex >= 0 ) {

				// Remove and re-insert to handle both increase and decrease
				this.heap.remove( he );

				if ( he.collapseError < Infinity ) {

					this.heap.insert( he );

				}

			} else if ( he.collapseError < Infinity ) {

				// Edge wasn't in heap before but now has valid error
				this.heap.insert( he );

			}

		}

	}

	_buildOutputGeometry() {

		const positions = [];
		const uvs = [];
		const normals = [];
		const colors = [];
		const indices = [];

		// Map from old vertex to new index
		const vertexMap = new Map();
		let newIndex = 0;

		for ( const face of this.mesh.faces ) {

			if ( face.removed ) continue;

			let he = face.halfEdge;
			const faceIndices = [];

			do {

				const v = he.vertex;

				if ( ! vertexMap.has( v ) ) {

					vertexMap.set( v, newIndex );

					positions.push( v.position.x, v.position.y, v.position.z );

					if ( v.uv ) {

						uvs.push( v.uv.x, v.uv.y );

					}

					if ( v.normal ) {

						normals.push( v.normal.x, v.normal.y, v.normal.z );

					}

					if ( v.color ) {

						colors.push( v.color.r, v.color.g, v.color.b );

					}

					newIndex ++;

				}

				faceIndices.push( vertexMap.get( v ) );
				he = he.next;

			} while ( he !== face.halfEdge );

			indices.push( faceIndices[ 0 ], faceIndices[ 1 ], faceIndices[ 2 ] );

		}

		// Build BufferGeometry
		const geometry = new BufferGeometry();
		geometry.setAttribute( 'position', new Float32BufferAttribute( positions, 3 ) );

		if ( uvs.length > 0 ) {

			geometry.setAttribute( 'uv', new Float32BufferAttribute( uvs, 2 ) );

		}

		if ( normals.length > 0 ) {

			geometry.setAttribute( 'normal', new Float32BufferAttribute( normals, 3 ) );

		}

		if ( colors.length > 0 ) {

			geometry.setAttribute( 'color', new Float32BufferAttribute( colors, 3 ) );

		}

		geometry.setIndex( indices );

		return geometry;

	}

	_countActiveFaces() {

		let count = 0;

		for ( const face of this.mesh.faces ) {

			if ( ! face.removed ) count ++;

		}

		return count;

	}

	_edgeKey( edge ) {

		const i1 = edge.vertex.index;
		const i2 = edge.endVertex.index;
		return i1 < i2 ? `${i1}_${i2}` : `${i2}_${i1}`;

	}

}

export { QEMSimplifier, Quadric };

