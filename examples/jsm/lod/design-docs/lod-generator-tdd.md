# Technical Design Document (TDD)
# Automatic LOD Generator for Three.js

**Version:** 1.0  
**Date:** November 2024  
**Status:** Draft  

---

## 1. Overview

This document describes the technical implementation of the Automatic LOD Generator system for Three.js. It covers algorithms, data structures, class designs, and integration patterns.

### 1.1 Design Goals

- **Standalone**: Zero modifications to Three.js core files
- **Performant**: Sub-second generation for typical meshes (<100K triangles)
- **Memory-efficient**: Minimal overhead, proper disposal
- **Extensible**: Plugin architecture for future enhancements

### 1.2 Module Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                     LOD Generator System                        │
├─────────────────────────────────────────────────────────────────┤
│  Layer 4: Applications                                          │
│  ┌─────────────┐ ┌─────────────┐ ┌─────────────┐               │
│  │ EditorPanel │ │ Examples    │ │ User Apps   │               │
│  └──────┬──────┘ └──────┬──────┘ └──────┬──────┘               │
├─────────┴───────────────┴───────────────┴───────────────────────┤
│  Layer 3: High-Level API                                        │
│  ┌─────────────────────┐ ┌─────────────────────┐               │
│  │    LODGenerator     │ │ GLTFLODExtension    │               │
│  └──────────┬──────────┘ └──────────┬──────────┘               │
├─────────────┴────────────────────────┴──────────────────────────┤
│  Layer 2: Core Algorithms                                       │
│  ┌─────────────┐ ┌─────────────┐ ┌─────────────┐               │
│  │QEMSimplifier│ │DistanceCalc │ │ WorkerPool  │               │
│  └─────────────┘ └─────────────┘ └─────────────┘               │
├─────────────────────────────────────────────────────────────────┤
│  Layer 1: Data Structures                                       │
│  ┌─────────────┐ ┌─────────────┐ ┌─────────────┐               │
│  │   Quadric   │ │  HalfEdge   │ │  MinHeap    │               │
│  └─────────────┘ └─────────────┘ └─────────────┘               │
├─────────────────────────────────────────────────────────────────┤
│  Layer 0: Three.js (unchanged)                                  │
│  ┌─────────────┐ ┌─────────────┐ ┌─────────────┐               │
│  │BufferGeom   │ │    LOD      │ │GLTFExporter │               │
│  └─────────────┘ └─────────────┘ └─────────────┘               │
└─────────────────────────────────────────────────────────────────┘
```

---

## 2. QEM Simplification Algorithm

### 2.1 Algorithm Overview

The Quadric Error Metric (QEM) algorithm by Garland & Heckbert (1997) is the gold standard for mesh simplification. It works by iteratively collapsing edges while minimizing geometric error.

**Key Insight**: Each vertex accumulates error from its adjacent planes. When collapsing an edge, we find the optimal new position that minimizes the combined error.

### 2.2 Mathematical Foundation

#### 2.2.1 Quadric Matrix

For a plane with equation `ax + by + cz + d = 0`, the fundamental quadric is:

```
      ┌                    ┐
      │ a²   ab   ac   ad  │
Kp =  │ ab   b²   bc   bd  │
      │ ac   bc   c²   cd  │
      │ ad   bd   cd   d²  │
      └                    ┘
```

For a vertex v, the squared distance to plane p is: `d²(v,p) = vᵀKpv`

#### 2.2.2 Vertex Quadric

The quadric for vertex v is the sum of all adjacent face quadrics:

```
Q(v) = Σ Kp  for all planes p adjacent to v
```

#### 2.2.3 Edge Collapse Error

For edge (v₁, v₂), the combined quadric is Q = Q(v₁) + Q(v₂).

The optimal collapse position v̄ minimizes: `error = v̄ᵀ Q v̄`

Solving ∂error/∂v̄ = 0 gives: `v̄ = Q⁻¹ × [0, 0, 0, 1]ᵀ`

If Q is not invertible, use the midpoint or one of the endpoints.

### 2.3 Data Structures

#### 2.3.1 Quadric Class

```javascript
/**
 * 4x4 symmetric matrix stored as 10 unique values (upper triangle)
 * Layout: [a², ab, ac, ad, b², bc, bd, c², cd, d²]
 */
class Quadric {
    constructor() {
        this.data = new Float64Array(10);
    }
    
    // Initialize from plane (normal + d value)
    setFromPlane(nx, ny, nz, d) {
        const data = this.data;
        data[0] = nx * nx;  // a²
        data[1] = nx * ny;  // ab
        data[2] = nx * nz;  // ac
        data[3] = nx * d;   // ad
        data[4] = ny * ny;  // b²
        data[5] = ny * nz;  // bc
        data[6] = ny * d;   // bd
        data[7] = nz * nz;  // c²
        data[8] = nz * d;   // cd
        data[9] = d * d;    // d²
        return this;
    }
    
    // Add another quadric (Q1 + Q2)
    add(quadric) {
        for (let i = 0; i < 10; i++) {
            this.data[i] += quadric.data[i];
        }
        return this;
    }
    
    // Evaluate error at position (x, y, z)
    evaluate(x, y, z) {
        const d = this.data;
        // vᵀQv = a²x² + 2abxy + 2acxz + 2adx + b²y² + 2bcyz + 2bdy + c²z² + 2cdz + d²
        return (
            d[0] * x * x + 2 * d[1] * x * y + 2 * d[2] * x * z + 2 * d[3] * x +
            d[4] * y * y + 2 * d[5] * y * z + 2 * d[6] * y +
            d[7] * z * z + 2 * d[8] * z + d[9]
        );
    }
    
    // Solve for optimal position (returns null if singular)
    solveOptimal(target) {
        // Build 3x3 matrix from upper-left of Q
        // Solve Ax = b where A = Q[0:3,0:3], b = -[ad, bd, cd]
        const d = this.data;
        const det = this._determinant3x3(d[0], d[1], d[2], d[1], d[4], d[5], d[2], d[5], d[7]);
        
        if (Math.abs(det) < 1e-10) return null;
        
        const invDet = 1 / det;
        // Cramer's rule for 3x3
        target.x = this._determinant3x3(-d[3], d[1], d[2], -d[6], d[4], d[5], -d[8], d[5], d[7]) * invDet;
        target.y = this._determinant3x3(d[0], -d[3], d[2], d[1], -d[6], d[5], d[2], -d[8], d[7]) * invDet;
        target.z = this._determinant3x3(d[0], d[1], -d[3], d[1], d[4], -d[6], d[2], d[5], -d[8]) * invDet;
        
        return target;
    }
    
    _determinant3x3(a, b, c, d, e, f, g, h, i) {
        return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    }
}
```

#### 2.3.2 Half-Edge Mesh Structure

```javascript
/**
 * Half-edge data structure for efficient mesh traversal
 */
class HalfEdgeMesh {
    constructor() {
        this.vertices = [];    // HEVertex[]
        this.halfEdges = [];   // HalfEdge[]
        this.faces = [];       // HEFace[]
        
        // Maps for fast lookup
        this.edgeMap = new Map();  // "v1_v2" -> HalfEdge
    }
    
    buildFromBufferGeometry(geometry) {
        const position = geometry.getAttribute('position');
        const index = geometry.getIndex();
        
        // Create vertices
        for (let i = 0; i < position.count; i++) {
            this.vertices.push(new HEVertex(
                position.getX(i),
                position.getY(i),
                position.getZ(i),
                i
            ));
        }
        
        // Create faces and half-edges
        const indices = index ? index.array : null;
        const faceCount = indices ? indices.length / 3 : position.count / 3;
        
        for (let f = 0; f < faceCount; f++) {
            const i0 = indices ? indices[f * 3] : f * 3;
            const i1 = indices ? indices[f * 3 + 1] : f * 3 + 1;
            const i2 = indices ? indices[f * 3 + 2] : f * 3 + 2;
            
            this.addFace(i0, i1, i2);
        }
        
        // Link twin half-edges
        this.linkTwins();
    }
    
    addFace(i0, i1, i2) {
        const face = new HEFace();
        const he0 = new HalfEdge(this.vertices[i0], face);
        const he1 = new HalfEdge(this.vertices[i1], face);
        const he2 = new HalfEdge(this.vertices[i2], face);
        
        he0.next = he1; he1.next = he2; he2.next = he0;
        he0.prev = he2; he1.prev = he0; he2.prev = he1;
        
        face.halfEdge = he0;
        face.computeNormal();
        
        this.halfEdges.push(he0, he1, he2);
        this.faces.push(face);
        
        // Store in edge map for twin linking
        this.edgeMap.set(`${i0}_${i1}`, he0);
        this.edgeMap.set(`${i1}_${i2}`, he1);
        this.edgeMap.set(`${i2}_${i0}`, he2);
    }
    
    linkTwins() {
        for (const [key, he] of this.edgeMap) {
            const [v1, v2] = key.split('_');
            const twinKey = `${v2}_${v1}`;
            const twin = this.edgeMap.get(twinKey);
            if (twin) {
                he.twin = twin;
                twin.twin = he;
            }
        }
    }
}

class HEVertex {
    constructor(x, y, z, index) {
        this.position = new Vector3(x, y, z);
        this.index = index;
        this.halfEdge = null;  // One outgoing half-edge
        this.quadric = new Quadric();
        
        // Attributes (interpolated during collapse)
        this.uv = null;
        this.normal = null;
        this.color = null;
    }
}

class HalfEdge {
    constructor(vertex, face) {
        this.vertex = vertex;   // Origin vertex
        this.face = face;
        this.twin = null;       // Opposite half-edge
        this.next = null;       // Next half-edge in face
        this.prev = null;       // Previous half-edge in face
        
        // Collapse metadata
        this.collapseError = Infinity;
        this.collapseTarget = new Vector3();
        this.heapIndex = -1;    // Position in min-heap
    }
    
    get endVertex() {
        return this.next.vertex;
    }
    
    isBoundary() {
        return this.twin === null;
    }
}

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
        
        _edge1.subVectors(v1, v0);
        _edge2.subVectors(v2, v0);
        this.normal.crossVectors(_edge1, _edge2).normalize();
    }
}
```

#### 2.3.3 Min-Heap for Edge Priority

```javascript
/**
 * Binary min-heap with decrease-key support
 */
class EdgeHeap {
    constructor() {
        this.heap = [];
        this.size = 0;
    }
    
    insert(edge) {
        edge.heapIndex = this.size;
        this.heap[this.size] = edge;
        this.size++;
        this._bubbleUp(edge.heapIndex);
    }
    
    extractMin() {
        if (this.size === 0) return null;
        
        const min = this.heap[0];
        min.heapIndex = -1;
        
        this.size--;
        if (this.size > 0) {
            this.heap[0] = this.heap[this.size];
            this.heap[0].heapIndex = 0;
            this._bubbleDown(0);
        }
        
        return min;
    }
    
    decreaseKey(edge) {
        if (edge.heapIndex >= 0) {
            this._bubbleUp(edge.heapIndex);
        }
    }
    
    remove(edge) {
        if (edge.heapIndex < 0) return;
        
        const index = edge.heapIndex;
        edge.heapIndex = -1;
        
        this.size--;
        if (index < this.size) {
            this.heap[index] = this.heap[this.size];
            this.heap[index].heapIndex = index;
            this._bubbleUp(index);
            this._bubbleDown(index);
        }
    }
    
    _bubbleUp(index) {
        while (index > 0) {
            const parentIndex = (index - 1) >> 1;
            if (this.heap[index].collapseError >= this.heap[parentIndex].collapseError) break;
            this._swap(index, parentIndex);
            index = parentIndex;
        }
    }
    
    _bubbleDown(index) {
        while (true) {
            const left = (index << 1) + 1;
            const right = left + 1;
            let smallest = index;
            
            if (left < this.size && this.heap[left].collapseError < this.heap[smallest].collapseError) {
                smallest = left;
            }
            if (right < this.size && this.heap[right].collapseError < this.heap[smallest].collapseError) {
                smallest = right;
            }
            
            if (smallest === index) break;
            this._swap(index, smallest);
            index = smallest;
        }
    }
    
    _swap(i, j) {
        const temp = this.heap[i];
        this.heap[i] = this.heap[j];
        this.heap[j] = temp;
        this.heap[i].heapIndex = i;
        this.heap[j].heapIndex = j;
    }
}
```

### 2.4 Main Simplification Algorithm

```javascript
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
    
    simplify(geometry, options = {}) {
        const startTime = performance.now();
        
        const ratio = options.ratio ?? 0.5;
        this.preserveBoundary = options.preserveBoundary ?? true;
        this.preserveUVSeams = options.preserveUVSeams ?? true;
        
        // 1. Build half-edge mesh
        this.mesh = new HalfEdgeMesh();
        this.mesh.buildFromBufferGeometry(geometry);
        
        // Copy attributes
        this._copyAttributes(geometry);
        
        // 2. Compute initial quadrics
        this._computeVertexQuadrics();
        
        // 3. Initialize edge heap
        this.heap = new EdgeHeap();
        this._initializeEdgeHeap();
        
        // 4. Collapse edges until target
        const targetFaces = Math.floor(this.mesh.faces.length * ratio);
        let currentFaces = this.mesh.faces.filter(f => !f.removed).length;
        
        while (currentFaces > targetFaces && this.heap.size > 0) {
            const edge = this.heap.extractMin();
            
            if (!this._isCollapseValid(edge)) continue;
            
            this._collapseEdge(edge);
            currentFaces = this.mesh.faces.filter(f => !f.removed).length;
        }
        
        // 5. Build output geometry
        const result = this._buildOutputGeometry(geometry);
        
        // Store stats
        const originalFaces = this.mesh.faces.length;
        const finalFaces = currentFaces;
        this.stats = {
            originalVertices: geometry.getAttribute('position').count,
            originalTriangles: originalFaces,
            finalVertices: result.getAttribute('position').count,
            finalTriangles: finalFaces,
            ratio: finalFaces / originalFaces,
            timeTaken: performance.now() - startTime
        };
        
        return result;
    }
    
    _computeVertexQuadrics() {
        // Compute face quadrics and sum to vertices
        for (const face of this.mesh.faces) {
            const n = face.normal;
            const p = face.halfEdge.vertex.position;
            const d = -n.dot(p);
            
            const faceQuadric = new Quadric().setFromPlane(n.x, n.y, n.z, d);
            
            // Add to all vertices of face
            let he = face.halfEdge;
            do {
                he.vertex.quadric.add(faceQuadric);
                he = he.next;
            } while (he !== face.halfEdge);
        }
        
        // Add boundary constraints
        if (this.preserveBoundary) {
            this._addBoundaryConstraints();
        }
    }
    
    _addBoundaryConstraints() {
        for (const he of this.mesh.halfEdges) {
            if (he.isBoundary()) {
                // Create constraint plane perpendicular to edge
                const v0 = he.vertex.position;
                const v1 = he.endVertex.position;
                const edge = _tempVec.subVectors(v1, v0).normalize();
                const faceNormal = he.face.normal;
                const constraintNormal = _tempVec2.crossVectors(edge, faceNormal).normalize();
                const d = -constraintNormal.dot(v0);
                
                const constraint = new Quadric().setFromPlane(
                    constraintNormal.x * this.boundaryWeight,
                    constraintNormal.y * this.boundaryWeight,
                    constraintNormal.z * this.boundaryWeight,
                    d * this.boundaryWeight
                );
                
                he.vertex.quadric.add(constraint);
                he.endVertex.quadric.add(constraint);
            }
        }
    }
    
    _initializeEdgeHeap() {
        const processed = new Set();
        
        for (const he of this.mesh.halfEdges) {
            const key = this._edgeKey(he);
            if (processed.has(key)) continue;
            processed.add(key);
            
            this._computeEdgeError(he);
            this.heap.insert(he);
        }
    }
    
    _computeEdgeError(edge) {
        const v1 = edge.vertex;
        const v2 = edge.endVertex;
        
        // Combined quadric
        const Q = new Quadric();
        Q.add(v1.quadric);
        Q.add(v2.quadric);
        
        // Try to solve for optimal position
        const optimal = Q.solveOptimal(edge.collapseTarget);
        
        if (optimal === null) {
            // Fallback: use midpoint
            edge.collapseTarget.addVectors(v1.position, v2.position).multiplyScalar(0.5);
        }
        
        // Compute error at collapse target
        edge.collapseError = Q.evaluate(
            edge.collapseTarget.x,
            edge.collapseTarget.y,
            edge.collapseTarget.z
        );
        
        // Add penalty for boundary edges if preserving
        if (this.preserveBoundary && edge.isBoundary()) {
            edge.collapseError += this.boundaryWeight * 1000;
        }
    }
    
    _isCollapseValid(edge) {
        if (edge.vertex.removed || edge.endVertex.removed) return false;
        if (edge.face.removed) return false;
        
        // Check for mesh inversion
        return this._checkNoInversion(edge);
    }
    
    _checkNoInversion(edge) {
        const target = edge.collapseTarget;
        const v1 = edge.vertex;
        const v2 = edge.endVertex;
        
        // Check all faces around v1 and v2
        const affectedFaces = this._getAffectedFaces(v1, v2);
        
        for (const face of affectedFaces) {
            if (face.removed) continue;
            
            // Compute new normal after collapse
            const newNormal = this._computeNewNormal(face, v1, v2, target);
            if (newNormal === null) continue;
            
            // Check if normal flips
            if (newNormal.dot(face.normal) < 0.1) {
                return false;  // Would cause inversion
            }
        }
        
        return true;
    }
    
    _collapseEdge(edge) {
        const v1 = edge.vertex;
        const v2 = edge.endVertex;
        
        // Move v1 to collapse target
        v1.position.copy(edge.collapseTarget);
        
        // Merge quadrics
        v1.quadric.add(v2.quadric);
        
        // Interpolate attributes
        this._interpolateAttributes(v1, v2, edge.collapseTarget);
        
        // Update mesh topology
        this._updateTopology(edge);
        
        // Mark v2 as removed
        v2.removed = true;
        
        // Update affected edges in heap
        this._updateAffectedEdges(v1);
    }
    
    _interpolateAttributes(v1, v2, target) {
        // Compute interpolation factor based on distance
        const d1 = v1.position.distanceTo(target);
        const d2 = v2.position.distanceTo(target);
        const t = d1 / (d1 + d2 + 1e-10);
        
        if (v1.uv && v2.uv) {
            v1.uv.lerp(v2.uv, t);
        }
        
        if (v1.normal && v2.normal) {
            v1.normal.lerp(v2.normal, t).normalize();
        }
        
        if (v1.color && v2.color) {
            v1.color.lerp(v2.color, t);
        }
    }
    
    _buildOutputGeometry(sourceGeometry) {
        const positions = [];
        const indices = [];
        const uvs = [];
        const normals = [];
        const colors = [];
        
        // Collect valid vertices
        const vertexMap = new Map();
        let newIndex = 0;
        
        for (const face of this.mesh.faces) {
            if (face.removed) continue;
            
            let he = face.halfEdge;
            const faceIndices = [];
            
            do {
                const v = he.vertex;
                
                if (!vertexMap.has(v)) {
                    vertexMap.set(v, newIndex);
                    positions.push(v.position.x, v.position.y, v.position.z);
                    
                    if (v.uv) uvs.push(v.uv.x, v.uv.y);
                    if (v.normal) normals.push(v.normal.x, v.normal.y, v.normal.z);
                    if (v.color) colors.push(v.color.r, v.color.g, v.color.b);
                    
                    newIndex++;
                }
                
                faceIndices.push(vertexMap.get(v));
                he = he.next;
            } while (he !== face.halfEdge);
            
            indices.push(faceIndices[0], faceIndices[1], faceIndices[2]);
        }
        
        // Build BufferGeometry
        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
        geometry.setIndex(indices);
        
        if (uvs.length > 0) {
            geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
        }
        if (normals.length > 0) {
            geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
        }
        if (colors.length > 0) {
            geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
        }
        
        return geometry;
    }
    
    _edgeKey(edge) {
        const i1 = edge.vertex.index;
        const i2 = edge.endVertex.index;
        return i1 < i2 ? `${i1}_${i2}` : `${i2}_${i1}`;
    }
    
    getStats() {
        return this.stats;
    }
    
    dispose() {
        this.mesh = null;
        this.heap = null;
    }
}
```

---

## 3. LOD Generator Design

### 3.1 Class Structure

```javascript
class LODGenerator {
    constructor(options = {}) {
        this.simplifier = new QEMSimplifier();
        this.workerEnabled = options.workerEnabled ?? false;
        this.workerPool = null;
        this.cache = new WeakMap();
        
        if (this.workerEnabled) {
            this._initWorkerPool(options.workerCount);
        }
    }
    
    generate(mesh, config = {}) {
        const levels = config.levels ?? [
            { ratio: 1.0, distance: 0 },
            { ratio: 0.5, distance: 50 },
            { ratio: 0.2, distance: 100 }
        ];
        
        const hysteresis = config.hysteresis ?? 0.05;
        const geometry = mesh.geometry;
        const material = mesh.material;
        
        // Create LOD object
        const lod = new LOD();
        lod.position.copy(mesh.position);
        lod.rotation.copy(mesh.rotation);
        lod.scale.copy(mesh.scale);
        
        // Generate each level
        for (let i = 0; i < levels.length; i++) {
            const level = levels[i];
            let levelGeometry;
            
            if (level.ratio >= 1.0) {
                levelGeometry = geometry;
            } else {
                levelGeometry = this.simplifier.simplify(geometry, {
                    ratio: level.ratio,
                    preserveBoundary: config.preserveBoundary,
                    preserveUVSeams: config.preserveUVSeams
                });
            }
            
            const levelMesh = new Mesh(levelGeometry, material);
            lod.addLevel(levelMesh, level.distance, hysteresis);
            
            if (config.onProgress) {
                config.onProgress(i, 1.0);
            }
        }
        
        return lod;
    }
    
    async generateAsync(mesh, config = {}) {
        if (!this.workerEnabled) {
            return this.generate(mesh, config);
        }
        
        return new Promise((resolve, reject) => {
            const levels = config.levels ?? [
                { ratio: 1.0, distance: 0 },
                { ratio: 0.5, distance: 50 },
                { ratio: 0.2, distance: 100 }
            ];
            
            this.workerPool.process({
                geometry: this._serializeGeometry(mesh.geometry),
                levels: levels,
                options: {
                    preserveBoundary: config.preserveBoundary,
                    preserveUVSeams: config.preserveUVSeams
                }
            }, (result) => {
                const lod = this._buildLODFromWorkerResult(mesh, result, levels, config);
                resolve(lod);
            }, (error) => {
                reject(error);
            }, (level, progress) => {
                if (config.onProgress) {
                    config.onProgress(level, progress);
                }
            });
        });
    }
    
    generateGeometries(geometry, config = {}) {
        const levels = config.levels ?? [
            { ratio: 1.0 },
            { ratio: 0.5 },
            { ratio: 0.2 }
        ];
        
        return levels.map(level => {
            if (level.ratio >= 1.0) {
                return geometry;
            }
            return this.simplifier.simplify(geometry, {
                ratio: level.ratio,
                preserveBoundary: config.preserveBoundary,
                preserveUVSeams: config.preserveUVSeams
            });
        });
    }
    
    dispose() {
        if (this.workerPool) {
            this.workerPool.terminate();
        }
        this.simplifier.dispose();
    }
}
```

### 3.2 Worker Pool Implementation

```javascript
class LODWorkerPool {
    constructor(workerCount = navigator.hardwareConcurrency || 4) {
        this.workers = [];
        this.taskQueue = [];
        this.activeWorkers = new Set();
        
        for (let i = 0; i < workerCount; i++) {
            const worker = new Worker(
                new URL('./LODGeneratorWorker.js', import.meta.url),
                { type: 'module' }
            );
            this.workers.push(worker);
        }
    }
    
    process(data, onComplete, onError, onProgress) {
        const task = { data, onComplete, onError, onProgress };
        
        const availableWorker = this.workers.find(w => !this.activeWorkers.has(w));
        
        if (availableWorker) {
            this._runTask(availableWorker, task);
        } else {
            this.taskQueue.push(task);
        }
    }
    
    _runTask(worker, task) {
        this.activeWorkers.add(worker);
        
        const handler = (event) => {
            const { type, data } = event.data;
            
            switch (type) {
                case 'progress':
                    task.onProgress?.(data.level, data.progress);
                    break;
                    
                case 'complete':
                    worker.removeEventListener('message', handler);
                    this.activeWorkers.delete(worker);
                    task.onComplete(data);
                    this._processNextTask(worker);
                    break;
                    
                case 'error':
                    worker.removeEventListener('message', handler);
                    this.activeWorkers.delete(worker);
                    task.onError(new Error(data.message));
                    this._processNextTask(worker);
                    break;
            }
        };
        
        worker.addEventListener('message', handler);
        worker.postMessage(task.data);
    }
    
    terminate() {
        this.workers.forEach(w => w.terminate());
        this.workers = [];
    }
}
```

### 3.3 Worker Script

```javascript
// LODGeneratorWorker.js
import { QEMSimplifier } from './QEMSimplifier.js';
import { BufferGeometry, Float32BufferAttribute } from 'three';

const simplifier = new QEMSimplifier();

self.onmessage = function(event) {
    const { geometry, levels, options } = event.data;
    
    try {
        const sourceGeometry = deserializeGeometry(geometry);
        const results = [];
        
        for (let i = 0; i < levels.length; i++) {
            const level = levels[i];
            
            let resultGeometry;
            if (level.ratio >= 1.0) {
                resultGeometry = sourceGeometry;
            } else {
                resultGeometry = simplifier.simplify(sourceGeometry, {
                    ratio: level.ratio,
                    ...options
                });
            }
            
            results.push(serializeGeometry(resultGeometry));
            
            self.postMessage({
                type: 'progress',
                data: { level: i, progress: 1.0 }
            });
        }
        
        self.postMessage({
            type: 'complete',
            data: { geometries: results }
        });
        
    } catch (error) {
        self.postMessage({
            type: 'error',
            data: { message: error.message }
        });
    }
};

function serializeGeometry(geometry) {
    const data = {
        attributes: {},
        index: null
    };
    
    for (const name in geometry.attributes) {
        const attr = geometry.attributes[name];
        data.attributes[name] = {
            array: attr.array,
            itemSize: attr.itemSize
        };
    }
    
    if (geometry.index) {
        data.index = geometry.index.array;
    }
    
    return data;
}

function deserializeGeometry(data) {
    const geometry = new BufferGeometry();
    
    for (const name in data.attributes) {
        const attr = data.attributes[name];
        geometry.setAttribute(name, new Float32BufferAttribute(attr.array, attr.itemSize));
    }
    
    if (data.index) {
        geometry.setIndex(Array.from(data.index));
    }
    
    return geometry;
}
```

---

## 4. Distance Calculator Design

### 4.1 Screen Coverage Calculation

```javascript
class LODDistanceCalculator {
    constructor(camera) {
        this.camera = camera;
        
        // Presets
        this.presets = {
            performance: { screenCoverage: [0.3, 0.1, 0.03, 0.01] },
            balanced: { screenCoverage: [0.5, 0.2, 0.1, 0.05] },
            quality: { screenCoverage: [0.7, 0.4, 0.2, 0.1] }
        };
    }
    
    calculateDistances(mesh, options = {}) {
        const screenCoverage = options.screenCoverage 
            ?? this.presets[options.preset]?.screenCoverage 
            ?? this.presets.balanced.screenCoverage;
        
        // Get mesh bounding sphere
        if (!mesh.geometry.boundingSphere) {
            mesh.geometry.computeBoundingSphere();
        }
        const radius = mesh.geometry.boundingSphere.radius;
        const scale = Math.max(mesh.scale.x, mesh.scale.y, mesh.scale.z);
        const worldRadius = radius * scale;
        
        // Calculate distances for each coverage target
        const distances = [0];  // LOD0 always at distance 0
        
        for (const coverage of screenCoverage) {
            const distance = this._calculateDistance(worldRadius, coverage);
            distances.push(Math.max(distance, distances[distances.length - 1] + 1));
        }
        
        // Apply min/max constraints
        if (options.minDistance !== undefined) {
            for (let i = 1; i < distances.length; i++) {
                distances[i] = Math.max(distances[i], options.minDistance);
            }
        }
        if (options.maxDistance !== undefined) {
            for (let i = 1; i < distances.length; i++) {
                distances[i] = Math.min(distances[i], options.maxDistance);
            }
        }
        
        return distances;
    }
    
    _calculateDistance(objectRadius, screenCoverage) {
        if (this.camera.isPerspectiveCamera) {
            // For perspective: distance = radius / (tan(fov/2) * coverage)
            const fovRadians = this.camera.fov * Math.PI / 180;
            const halfFovTan = Math.tan(fovRadians / 2);
            return objectRadius / (halfFovTan * screenCoverage);
        } else {
            // For orthographic: use camera height
            const cameraHeight = (this.camera.top - this.camera.bottom);
            return objectRadius / (cameraHeight * screenCoverage * 0.5);
        }
    }
    
    applyDistances(lod, distances) {
        const levels = lod.levels;
        
        for (let i = 0; i < levels.length && i < distances.length; i++) {
            levels[i].distance = distances[i];
        }
    }
    
    getPreset(name) {
        return this.presets[name] ?? this.presets.balanced;
    }
}
```

---

## 5. glTF LOD Extension

### 5.1 Exporter Plugin

```javascript
class GLTFLODExtension {
    constructor(writer) {
        this.writer = writer;
        this.name = 'MSFT_lod';
        this.lodNodes = new Map();  // LOD object -> node indices
    }
    
    writeNode(object, nodeDef) {
        if (!object.isLOD) return;
        
        // Mark as LOD root for later processing
        this.lodNodes.set(object, {
            nodeDef,
            levels: object.levels
        });
    }
    
    afterParse(input) {
        const writer = this.writer;
        const json = writer.json;
        
        for (const [lod, data] of this.lodNodes) {
            const { nodeDef, levels } = data;
            
            // Get indices of LOD level nodes (excluding LOD0 which is the main node)
            const lodIds = [];
            const screenCoverage = [];
            
            for (let i = 1; i < levels.length; i++) {
                const levelObject = levels[i].object;
                const nodeIndex = this._findNodeIndex(json.nodes, levelObject);
                
                if (nodeIndex !== -1) {
                    lodIds.push(nodeIndex);
                    // Estimate screen coverage from distance
                    const coverage = this._estimateScreenCoverage(levels[i].distance, levels[0].distance);
                    screenCoverage.push(coverage);
                }
            }
            
            if (lodIds.length > 0) {
                // Add MSFT_lod extension to node
                nodeDef.extensions = nodeDef.extensions || {};
                nodeDef.extensions[this.name] = { ids: lodIds };
                
                // Add screen coverage as extras
                nodeDef.extras = nodeDef.extras || {};
                nodeDef.extras.MSFT_screencoverage = screenCoverage;
                
                // Mark extension as used
                writer.extensionsUsed[this.name] = true;
            }
        }
    }
    
    _findNodeIndex(nodes, object) {
        for (let i = 0; i < nodes.length; i++) {
            if (nodes[i].name === object.name || nodes[i].uuid === object.uuid) {
                return i;
            }
        }
        return -1;
    }
    
    _estimateScreenCoverage(distance, baseDistance) {
        if (distance <= baseDistance) return 1.0;
        // Inverse square falloff approximation
        return Math.max(0.01, baseDistance / distance);
    }
}
```

---

## 6. Editor Panel Design

### 6.1 Component Structure

```javascript
class LODGeneratorPanel {
    constructor(container, options = {}) {
        this.container = container;
        this.mesh = null;
        this.generator = new LODGenerator();
        this.calculator = null;
        this.previewLOD = null;
        
        // State
        this.levels = [
            { ratio: 1.0, distance: 0 },
            { ratio: 0.5, distance: 50 },
            { ratio: 0.2, distance: 100 }
        ];
        this.isGenerating = false;
        
        // Callbacks
        this.onGenerate = options.onGenerate;
        this.onPreview = options.onPreview;
        
        this._buildUI();
    }
    
    setMesh(mesh) {
        this.mesh = mesh;
        this._updateMeshInfo();
        this._updatePreview();
    }
    
    setCamera(camera) {
        this.calculator = new LODDistanceCalculator(camera);
    }
    
    _buildUI() {
        this.container.innerHTML = `
            <div class="lod-panel">
                <div class="lod-header">
                    <h3>LOD Generator</h3>
                </div>
                
                <div class="lod-mesh-info">
                    <div class="info-row">
                        <span>Triangles:</span>
                        <span class="mesh-triangles">-</span>
                    </div>
                    <div class="info-row">
                        <span>Vertices:</span>
                        <span class="mesh-vertices">-</span>
                    </div>
                </div>
                
                <div class="lod-levels"></div>
                
                <div class="lod-actions">
                    <button class="add-level">+ Add Level</button>
                    <button class="auto-distances">Auto Distances</button>
                </div>
                
                <div class="lod-options">
                    <label>
                        <input type="checkbox" class="preserve-boundary" checked>
                        Preserve Boundaries
                    </label>
                    <label>
                        <input type="checkbox" class="preserve-uv" checked>
                        Preserve UV Seams
                    </label>
                </div>
                
                <div class="lod-preview">
                    <div class="preview-buttons">
                        <button class="preview-btn" data-level="auto">Auto</button>
                    </div>
                </div>
                
                <div class="lod-generate">
                    <button class="generate-btn">Generate LODs</button>
                    <div class="progress-bar">
                        <div class="progress-fill"></div>
                    </div>
                </div>
            </div>
        `;
        
        this._bindEvents();
        this._renderLevels();
    }
    
    _renderLevels() {
        const container = this.container.querySelector('.lod-levels');
        const previewBtns = this.container.querySelector('.preview-buttons');
        
        container.innerHTML = '';
        
        // Keep auto button, clear rest
        previewBtns.innerHTML = '<button class="preview-btn" data-level="auto">Auto</button>';
        
        this.levels.forEach((level, index) => {
            const levelEl = document.createElement('div');
            levelEl.className = 'lod-level';
            levelEl.innerHTML = `
                <div class="level-header">
                    <span>LOD${index}</span>
                    ${index > 0 ? '<button class="remove-level" data-index="' + index + '">×</button>' : ''}
                </div>
                <div class="level-controls">
                    ${index === 0 ? '<div class="level-info">Original (100%)</div>' : `
                        <label>
                            Reduction:
                            <input type="range" class="ratio-slider" data-index="${index}" 
                                   min="0.01" max="0.99" step="0.01" value="${level.ratio}">
                            <span class="ratio-value">${Math.round(level.ratio * 100)}%</span>
                        </label>
                    `}
                    <label>
                        Distance:
                        <input type="number" class="distance-input" data-index="${index}" 
                               min="0" step="1" value="${level.distance}">
                    </label>
                    <div class="level-stats">
                        ~<span class="triangle-estimate">-</span> triangles
                    </div>
                </div>
            `;
            container.appendChild(levelEl);
            
            // Add preview button
            const previewBtn = document.createElement('button');
            previewBtn.className = 'preview-btn';
            previewBtn.dataset.level = index;
            previewBtn.textContent = `LOD${index}`;
            previewBtns.appendChild(previewBtn);
        });
        
        this._updateEstimates();
    }
    
    async _generate() {
        if (!this.mesh || this.isGenerating) return;
        
        this.isGenerating = true;
        this._setProgress(0);
        
        try {
            const lod = await this.generator.generateAsync(this.mesh, {
                levels: this.levels,
                preserveBoundary: this.container.querySelector('.preserve-boundary').checked,
                preserveUVSeams: this.container.querySelector('.preserve-uv').checked,
                onProgress: (level, progress) => {
                    const overall = (level + progress) / this.levels.length;
                    this._setProgress(overall);
                }
            });
            
            this._setProgress(1);
            
            if (this.onGenerate) {
                this.onGenerate(lod);
            }
            
        } catch (error) {
            console.error('LOD generation failed:', error);
        } finally {
            this.isGenerating = false;
        }
    }
    
    _setProgress(value) {
        const fill = this.container.querySelector('.progress-fill');
        fill.style.width = `${value * 100}%`;
    }
}
```

---

## 7. Memory Management

### 7.1 Disposal Strategy

```javascript
class LODGenerator {
    // ... existing code ...
    
    /**
     * Dispose all resources created by this generator
     */
    dispose() {
        // Terminate workers
        if (this.workerPool) {
            this.workerPool.terminate();
            this.workerPool = null;
        }
        
        // Clear cache
        this.cache = new WeakMap();
        
        // Dispose simplifier resources
        this.simplifier.dispose();
    }
    
    /**
     * Dispose a generated LOD object and its geometries
     */
    static disposeLOD(lod, disposeOriginal = false) {
        for (let i = 0; i < lod.levels.length; i++) {
            const level = lod.levels[i];
            
            // Skip original geometry if requested
            if (i === 0 && !disposeOriginal) continue;
            
            if (level.object.geometry) {
                level.object.geometry.dispose();
            }
        }
    }
}
```

### 7.2 Buffer Pooling (Optional Optimization)

```javascript
class BufferPool {
    constructor() {
        this.pools = new Map();  // size -> Float32Array[]
    }
    
    acquire(size) {
        const pool = this.pools.get(size);
        if (pool && pool.length > 0) {
            return pool.pop();
        }
        return new Float32Array(size);
    }
    
    release(buffer) {
        const size = buffer.length;
        if (!this.pools.has(size)) {
            this.pools.set(size, []);
        }
        
        const pool = this.pools.get(size);
        if (pool.length < 10) {  // Max 10 buffers per size
            pool.push(buffer);
        }
    }
    
    clear() {
        this.pools.clear();
    }
}
```

---

## 8. Error Handling

### 8.1 Error Types

```javascript
class LODGeneratorError extends Error {
    constructor(message, code, details = {}) {
        super(message);
        this.name = 'LODGeneratorError';
        this.code = code;
        this.details = details;
    }
}

const ErrorCodes = {
    INVALID_GEOMETRY: 'INVALID_GEOMETRY',
    SIMPLIFICATION_FAILED: 'SIMPLIFICATION_FAILED',
    WORKER_ERROR: 'WORKER_ERROR',
    CANCELLED: 'CANCELLED',
    INVALID_CONFIG: 'INVALID_CONFIG'
};
```

### 8.2 Validation

```javascript
class LODGenerator {
    _validateInput(mesh, config) {
        // Check mesh
        if (!mesh || !mesh.isMesh) {
            throw new LODGeneratorError(
                'Input must be a THREE.Mesh',
                ErrorCodes.INVALID_GEOMETRY
            );
        }
        
        // Check geometry
        const geometry = mesh.geometry;
        if (!geometry || !geometry.isBufferGeometry) {
            throw new LODGeneratorError(
                'Mesh must have a BufferGeometry',
                ErrorCodes.INVALID_GEOMETRY
            );
        }
        
        if (!geometry.getAttribute('position')) {
            throw new LODGeneratorError(
                'Geometry must have position attribute',
                ErrorCodes.INVALID_GEOMETRY
            );
        }
        
        // Check config
        if (config.levels) {
            for (const level of config.levels) {
                if (level.ratio < 0 || level.ratio > 1) {
                    throw new LODGeneratorError(
                        `Invalid ratio ${level.ratio}. Must be between 0 and 1.`,
                        ErrorCodes.INVALID_CONFIG,
                        { level }
                    );
                }
                if (level.distance < 0) {
                    throw new LODGeneratorError(
                        `Invalid distance ${level.distance}. Must be >= 0.`,
                        ErrorCodes.INVALID_CONFIG,
                        { level }
                    );
                }
            }
        }
    }
}
```

---

## 9. Performance Optimizations

### 9.1 Spatial Hashing for Vertex Merging

```javascript
class SpatialHash {
    constructor(cellSize = 0.001) {
        this.cellSize = cellSize;
        this.cells = new Map();
    }
    
    _hash(x, y, z) {
        const ix = Math.floor(x / this.cellSize);
        const iy = Math.floor(y / this.cellSize);
        const iz = Math.floor(z / this.cellSize);
        return `${ix},${iy},${iz}`;
    }
    
    insert(vertex) {
        const key = this._hash(vertex.position.x, vertex.position.y, vertex.position.z);
        if (!this.cells.has(key)) {
            this.cells.set(key, []);
        }
        this.cells.get(key).push(vertex);
    }
    
    findNear(position, tolerance = 0.0001) {
        const results = [];
        const key = this._hash(position.x, position.y, position.z);
        
        // Check this cell and neighbors
        for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
                for (let dz = -1; dz <= 1; dz++) {
                    const nKey = this._hash(
                        position.x + dx * this.cellSize,
                        position.y + dy * this.cellSize,
                        position.z + dz * this.cellSize
                    );
                    
                    const cell = this.cells.get(nKey);
                    if (cell) {
                        for (const v of cell) {
                            if (v.position.distanceToSquared(position) < tolerance * tolerance) {
                                results.push(v);
                            }
                        }
                    }
                }
            }
        }
        
        return results;
    }
}
```

### 9.2 Lazy Quadric Computation

```javascript
class LazyQuadric {
    constructor(vertex) {
        this.vertex = vertex;
        this._quadric = null;
        this._dirty = true;
    }
    
    get quadric() {
        if (this._dirty) {
            this._computeQuadric();
            this._dirty = false;
        }
        return this._quadric;
    }
    
    invalidate() {
        this._dirty = true;
    }
    
    _computeQuadric() {
        if (!this._quadric) {
            this._quadric = new Quadric();
        } else {
            this._quadric.reset();
        }
        
        // Compute from adjacent faces
        // ... implementation
    }
}
```

---

## 10. Testing Plan

### 10.1 Unit Test Structure

```javascript
// tests/QEMSimplifier.test.js
describe('QEMSimplifier', () => {
    describe('Quadric', () => {
        it('should compute correct quadric from plane', () => {
            const q = new Quadric().setFromPlane(0, 1, 0, -5);
            expect(q.evaluate(0, 5, 0)).toBeCloseTo(0);
            expect(q.evaluate(0, 6, 0)).toBeCloseTo(1);
        });
        
        it('should add quadrics correctly', () => {
            const q1 = new Quadric().setFromPlane(1, 0, 0, 0);
            const q2 = new Quadric().setFromPlane(0, 1, 0, 0);
            q1.add(q2);
            expect(q1.evaluate(0, 0, 0)).toBeCloseTo(0);
        });
        
        it('should solve optimal position', () => {
            // Two perpendicular planes intersecting at origin
            const q1 = new Quadric().setFromPlane(1, 0, 0, 0);
            const q2 = new Quadric().setFromPlane(0, 1, 0, 0);
            q1.add(q2);
            const target = new Vector3();
            q1.solveOptimal(target);
            expect(target.x).toBeCloseTo(0);
            expect(target.y).toBeCloseTo(0);
        });
    });
    
    describe('simplify', () => {
        it('should reduce triangle count to target ratio', () => {
            const geometry = new BoxGeometry(1, 1, 1, 10, 10, 10);
            const simplifier = new QEMSimplifier();
            const result = simplifier.simplify(geometry, { ratio: 0.5 });
            
            const originalCount = geometry.index.count / 3;
            const resultCount = result.index.count / 3;
            
            expect(resultCount).toBeLessThanOrEqual(originalCount * 0.55);
            expect(resultCount).toBeGreaterThanOrEqual(originalCount * 0.45);
        });
        
        it('should preserve UV coordinates', () => {
            const geometry = new PlaneGeometry(1, 1, 10, 10);
            const simplifier = new QEMSimplifier();
            const result = simplifier.simplify(geometry, { ratio: 0.5 });
            
            expect(result.getAttribute('uv')).toBeDefined();
            
            // Check UVs are in valid range
            const uvs = result.getAttribute('uv');
            for (let i = 0; i < uvs.count; i++) {
                expect(uvs.getX(i)).toBeGreaterThanOrEqual(0);
                expect(uvs.getX(i)).toBeLessThanOrEqual(1);
                expect(uvs.getY(i)).toBeGreaterThanOrEqual(0);
                expect(uvs.getY(i)).toBeLessThanOrEqual(1);
            }
        });
    });
});
```

### 10.2 Visual Regression Tests

```javascript
// tests/visual/lod-visual.test.js
describe('LOD Visual Quality', () => {
    it('should maintain visual similarity at 50% reduction', async () => {
        const original = await loadTestMesh('stanford-bunny.glb');
        const generator = new LODGenerator();
        const lod = generator.generate(original, {
            levels: [{ ratio: 1.0, distance: 0 }, { ratio: 0.5, distance: 50 }]
        });
        
        const similarity = await compareRenders(
            lod.levels[0].object,
            lod.levels[1].object,
            { camera: { distance: 2 } }
        );
        
        expect(similarity).toBeGreaterThan(0.95);  // 95% similar
    });
});
```

---

## 11. File Manifest

```
examples/jsm/
├── modifiers/
│   └── QEMSimplifier.js           # 800 lines
│
├── lod/
│   ├── LODGenerator.js            # 400 lines
│   ├── LODGeneratorWorker.js      # 150 lines
│   ├── LODDistanceCalculator.js   # 200 lines
│   ├── LODPresets.js              # 50 lines
│   └── index.js                   # 20 lines (exports)
│
├── exporters/
│   └── GLTFLODExtension.js        # 200 lines
│
└── editors/
    ├── LODGeneratorPanel.js       # 500 lines
    └── LODGeneratorPanel.css      # 200 lines

examples/
├── webgl_lod_generator.html       # 300 lines (interactive demo)
├── webgl_lod_export.html          # 150 lines (export demo)
└── webgl_lod_comparison.html      # 200 lines (visual comparison)

Total: ~3,170 lines of code
```

---

## 12. Implementation Timeline

| Phase | Duration | Deliverables |
|-------|----------|--------------|
| **Phase 1** | 2 weeks | QEMSimplifier, unit tests |
| **Phase 2** | 1 week | LODGenerator, worker support |
| **Phase 3** | 1 week | LODDistanceCalculator |
| **Phase 4** | 1 week | GLTFLODExtension |
| **Phase 5** | 2 weeks | Editor panel, examples |
| **Phase 6** | 1 week | Testing, documentation |

**Total: 8 weeks**

---

*End of Technical Design Document*

