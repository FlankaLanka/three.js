# Product Requirements Document (PRD)
# Automatic Level of Detail (LOD) Generator for Three.js

**Version:** 1.0  
**Date:** November 2024  
**Status:** Draft  

---

## Table of Contents

1. [Executive Summary](#1-executive-summary)
2. [Problem Statement](#2-problem-statement)
3. [Goals & Objectives](#3-goals--objectives)
4. [Scope & Constraints](#4-scope--constraints)
5. [Target Users](#5-target-users)
6. [Feature Requirements](#6-feature-requirements)
   - 6.1 [Mesh Simplification (QEM Algorithm)](#61-mesh-simplification-qem-algorithm)
   - 6.2 [Runtime LOD Builder](#62-runtime-lod-builder)
   - 6.3 [Editor Tool](#63-editor-tool)
   - 6.4 [glTF Export with LODs](#64-gltf-export-with-lods)
   - 6.5 [Auto-assign Based on Camera Distance](#65-auto-assign-based-on-camera-distance)
7. [Technical Architecture](#7-technical-architecture)
8. [API Design](#8-api-design)
9. [File Structure](#9-file-structure)
10. [User Experience (UX)](#10-user-experience-ux)
11. [Performance Requirements](#11-performance-requirements)
12. [Testing Strategy](#12-testing-strategy)
13. [Success Metrics](#13-success-metrics)
14. [Future Considerations](#14-future-considerations)

---

## 1. Executive Summary

Three.js currently provides a basic LOD (`THREE.LOD`) class for managing Level of Detail, but lacks tools to **generate** LOD meshes automatically. Developers must manually create simplified versions of their meshes or rely on external tools like Blender.

This PRD defines a **standalone** Automatic LOD Generator that brings Unity-like LOD authoring capabilities to Three.js, including:

- **Mesh simplification** using the Quadric Error Metric (QEM) algorithm
- **Runtime LOD builder** that generates multiple detail levels
- **Editor tool** with visual preview and adjustment controls
- **glTF export** with the MSFT_lod extension
- **Automatic LOD assignment** based on camera distance

**Critical Constraint:** This feature must be implemented as a **completely standalone module** with **absolutely NO modifications** to any original Three.js source files.

---

## 2. Problem Statement

### Current State

1. **Manual LOD Creation:** Developers must create LOD meshes manually in external tools (Blender, Maya, etc.) or procedurally generate different geometry at different detail levels.

2. **Existing SimplifyModifier Limitations:**
   - Uses Stan Melax's Progressive Mesh algorithm (1998) — simpler but lower quality than QEM
   - Takes vertex count to remove, not percentage-based reduction
   - No integration with the LOD system
   - No editor tooling

3. **No LOD Authoring Tools:** Unlike Unity or Unreal, Three.js has no visual tools for:
   - Previewing different LOD levels
   - Adjusting reduction percentages
   - Exporting models with embedded LODs

4. **Performance Impact:** Without easy-to-use LOD tools, many Three.js applications render full-detail meshes at all distances, leading to poor performance.

### Impact

- Increased development time for optimized 3D applications
- Poor performance in scenes with many complex meshes
- Barrier to entry for developers unfamiliar with external 3D tools

---

## 3. Goals & Objectives

### Primary Goals

| Goal | Description | Success Criteria |
|------|-------------|------------------|
| **G1** | Implement QEM mesh simplification | Algorithm produces visually acceptable results at 50%, 20%, 10% reduction |
| **G2** | Create runtime LOD builder | Generate 3 LOD levels from a single mesh in < 100ms for 10k vertices |
| **G3** | Build editor tool | Users can preview, adjust, and generate LODs visually |
| **G4** | Enable glTF export | Export LOD meshes using MSFT_lod extension |
| **G5** | Auto-assign LODs | LOD levels switch automatically based on camera distance |

### Non-Goals

- Modifying any existing Three.js core files
- Replacing the existing `SimplifyModifier`
- Supporting non-triangular geometry (quads, n-gons)
- Implementing streaming/progressive mesh loading
- GPU-based mesh simplification

---

## 4. Scope & Constraints

### In Scope

| Component | Description |
|-----------|-------------|
| QEM Simplifier | New mesh simplification class using Quadric Error Metrics |
| LOD Generator | Runtime LOD level generation with configurable reduction |
| Editor Panel | Sidebar panel in Three.js Editor for LOD authoring |
| MSFT_lod Exporter | GLTFExporter plugin for MSFT_lod extension |
| LOD Manager | Helper class for auto-distance-based LOD switching |
| Documentation | API docs, usage examples, and editor integration guide |

### Out of Scope

- Modifications to `src/` files
- GPU mesh processing (WebGPU compute shaders)
- Skeletal mesh LOD (bone count reduction)
- Texture LOD (mipmapping is handled separately)
- Imposter/billboard LOD generation

### Constraints

1. **Standalone Architecture:** All code must reside in `examples/jsm/` as addon modules
2. **No Build Dependencies:** Must work with standard Three.js import maps
3. **Browser Compatibility:** Must support all browsers Three.js supports
4. **Backward Compatibility:** Must work with existing `THREE.LOD` class
5. **Memory Efficiency:** Must not leak memory; proper disposal of generated geometries

---

## 5. Target Users

### Primary Users

| User Type | Needs | Technical Level |
|-----------|-------|-----------------|
| **Game Developers** | Quick LOD generation for game assets | Intermediate |
| **WebXR Developers** | Performance optimization for VR/AR | Intermediate |
| **3D Visualization Apps** | Large scene optimization | Beginner to Expert |
| **Three.js Editor Users** | Visual LOD authoring | Beginner |

### User Stories

1. **As a game developer**, I want to generate LODs for imported models so that my game runs smoothly with many objects.

2. **As an editor user**, I want to preview different LOD levels side-by-side so that I can tune the quality/performance tradeoff.

3. **As a WebXR developer**, I want to export my scene with embedded LODs so that other tools can use them.

4. **As a content creator**, I want to adjust reduction percentages with sliders so that I can find the right balance visually.

---

## 6. Feature Requirements

### 6.1 Mesh Simplification (QEM Algorithm)

#### 6.1.1 Overview

Implement the **Quadric Error Metric** algorithm for mesh simplification, based on the seminal paper by Garland & Heckbert (1997). QEM provides superior visual quality compared to simpler edge collapse methods.

#### 6.1.2 Algorithm Requirements

| Requirement | Priority | Description |
|-------------|----------|-------------|
| **QEM-001** | P0 | Compute quadric error matrices for each vertex |
| **QEM-002** | P0 | Use edge collapse with minimum error selection |
| **QEM-003** | P0 | Support percentage-based reduction (0-100%) |
| **QEM-004** | P0 | Preserve UV coordinates during simplification |
| **QEM-005** | P0 | Preserve vertex normals (interpolated) |
| **QEM-006** | P1 | Preserve vertex colors |
| **QEM-007** | P1 | Handle mesh boundaries/seams to prevent cracks |
| **QEM-008** | P1 | Support indexed and non-indexed geometries |
| **QEM-009** | P2 | Optional constraint planes for feature preservation |
| **QEM-010** | P2 | Progressive mesh output (ordered collapse list) |

#### 6.1.3 API Design

```javascript
import { QEMSimplifier } from 'three/addons/modifiers/QEMSimplifier.js';

const simplifier = new QEMSimplifier();

// Simplify to target ratio (0.0 - 1.0)
const simplifiedGeometry = simplifier.simplify(geometry, {
    ratio: 0.5,              // Keep 50% of triangles
    preserveBoundary: true,  // Don't collapse boundary edges
    preserveUVSeams: true,   // Protect UV island boundaries
    agressiveness: 7,        // Error threshold multiplier (higher = faster, lower quality)
    maxIterations: 100       // Max iterations per pass
});

// Or simplify to target triangle count
const simplifiedGeometry = simplifier.simplifyToTriangleCount(geometry, 5000);

// Get simplification statistics
const stats = simplifier.getStats();
// { originalTriangles, finalTriangles, ratio, timeTaken, errorMetric }
```

#### 6.1.4 Algorithm Details

The Quadric Error Metric works as follows:

1. **Initialization:**
   - For each vertex, compute the sum of quadric matrices from adjacent faces
   - Quadric Q for a plane (a,b,c,d) is the 4×4 matrix: Kp = [a² ab ac ad; ab b² bc bd; ac bc c² cd; ad bd cd d²]

2. **Edge Collapse:**
   - For each edge (v1, v2), compute the optimal collapse point that minimizes error
   - Error = v̄ᵀ (Q1 + Q2) v̄ where v̄ is the new vertex position
   - Use a min-heap to efficiently find the minimum-error edge

3. **Iteration:**
   - Collapse the minimum-error edge
   - Update neighboring edges' error values
   - Repeat until target reduction is reached

4. **Attribute Interpolation:**
   - Interpolate UVs, normals, colors using barycentric coordinates
   - For boundary edges, constrain collapse to preserve seams

---

### 6.2 Runtime LOD Builder

#### 6.2.1 Overview

A high-level utility that generates a complete `THREE.LOD` object from a single source mesh, with configurable reduction levels.

#### 6.2.2 Requirements

| Requirement | Priority | Description |
|-------------|----------|-------------|
| **LOD-001** | P0 | Generate N LOD levels from a single mesh |
| **LOD-002** | P0 | Configurable reduction ratios per level |
| **LOD-003** | P0 | Configurable distance thresholds per level |
| **LOD-004** | P0 | Preserve material references |
| **LOD-005** | P1 | Support multi-material meshes |
| **LOD-006** | P1 | Async generation with progress callback |
| **LOD-007** | P1 | Generate LODs in Web Worker |
| **LOD-008** | P2 | Cache generated LODs (WeakMap by geometry UUID) |
| **LOD-009** | P2 | Screen-space error-based distance calculation |

#### 6.2.3 API Design

```javascript
import { LODGenerator } from 'three/addons/lod/LODGenerator.js';

const generator = new LODGenerator();

// Default configuration (LOD0=100%, LOD1=50%, LOD2=20%)
const lodObject = generator.generate(mesh);

// Custom configuration
const lodObject = generator.generate(mesh, {
    levels: [
        { ratio: 1.0,  distance: 0 },     // LOD0: Original
        { ratio: 0.5,  distance: 50 },    // LOD1: 50% triangles
        { ratio: 0.2,  distance: 100 },   // LOD2: 20% triangles
        { ratio: 0.05, distance: 200 }    // LOD3: 5% triangles
    ],
    hysteresis: 0.05,  // 5% hysteresis to prevent flickering
    preserveBoundary: true,
    workerEnabled: true,
    onProgress: (level, progress) => console.log(`LOD${level}: ${progress * 100}%`)
});

// Async generation
const lodObject = await generator.generateAsync(mesh, config);

// Generate from BufferGeometry directly
const geometries = generator.generateGeometries(geometry, config);
// Returns: [ geometry100, geometry50, geometry20 ]
```

#### 6.2.4 Default LOD Configuration

Based on industry standards and empirical testing:

| Level | Reduction | Distance | Use Case |
|-------|-----------|----------|----------|
| LOD0 | 100% | 0 | Close-up, hero shots |
| LOD1 | 50% | Screen 30% | Mid-range viewing |
| LOD2 | 20% | Screen 15% | Background objects |
| LOD3 | 5% | Screen 5% | Distant objects |

---

### 6.3 Editor Tool

#### 6.3.1 Overview

A sidebar panel in the Three.js Editor that provides visual LOD authoring capabilities.

#### 6.3.2 Requirements

| Requirement | Priority | Description |
|-------------|----------|-------------|
| **EDT-001** | P0 | Add "LOD" tab to object properties sidebar |
| **EDT-002** | P0 | Display current mesh triangle/vertex count |
| **EDT-003** | P0 | Sliders for each LOD level reduction % |
| **EDT-004** | P0 | Number inputs for distance thresholds |
| **EDT-005** | P0 | "Generate LODs" button |
| **EDT-006** | P0 | Preview mode: switch between LOD levels |
| **EDT-007** | P1 | Side-by-side comparison view |
| **EDT-008** | P1 | Memory usage estimation per level |
| **EDT-009** | P1 | Undo/redo support for LOD operations |
| **EDT-010** | P2 | LOD level wireframe overlay |
| **EDT-011** | P2 | Screen-space error visualization |

#### 6.3.3 UI Mockup

```
┌─────────────────────────────────────────┐
│ 📐 LOD GENERATOR                    [?] │
├─────────────────────────────────────────┤
│ Source Mesh                             │
│ ├─ Triangles: 45,230                    │
│ ├─ Vertices:  22,615                    │
│ └─ Memory:    ~2.7 MB                   │
├─────────────────────────────────────────┤
│ LOD Levels                              │
│                                         │
│ ◉ LOD0 (Original)                       │
│   Distance: [    0    ] units           │
│   Triangles: 45,230  (100%)             │
│                                         │
│ ◉ LOD1                                  │
│   Reduction: [████████░░] 50%           │
│   Distance: [   50    ] units           │
│   Triangles: ~22,615  (50%)             │
│                                         │
│ ◉ LOD2                                  │
│   Reduction: [████░░░░░░] 20%           │
│   Distance: [  100    ] units           │
│   Triangles: ~9,046   (20%)             │
│                                         │
│ [ + Add Level ]  [ - Remove Level ]     │
├─────────────────────────────────────────┤
│ Options                                 │
│ ☑ Preserve Boundaries                   │
│ ☑ Preserve UV Seams                     │
│ ☐ Use Web Worker                        │
│ Hysteresis: [████░░░░░░] 5%             │
├─────────────────────────────────────────┤
│ Preview                                 │
│ [ LOD0 ] [ LOD1 ] [ LOD2 ] [ Auto ]     │
│                                         │
│ ☐ Show Wireframe Overlay                │
│ ☐ Side-by-Side Comparison               │
├─────────────────────────────────────────┤
│        [ Generate LODs ]                │
│                                         │
│ Progress: ████████░░░░░░░░ 53%          │
├─────────────────────────────────────────┤
│ Actions                                 │
│ [ Convert to LOD Object ]               │
│ [ Export with LODs (glTF) ]             │
└─────────────────────────────────────────┘
```

#### 6.3.4 Implementation Approach

Since we cannot modify original Three.js editor files, we will:

1. Create a **standalone HTML example** (`examples/webgl_lod_generator.html`)
2. Provide **injectable sidebar component** for editor integration
3. Document **manual integration steps** for users who want to add it to their editor fork

---

### 6.4 glTF Export with LODs

#### 6.4.1 Overview

Implement the `MSFT_lod` glTF extension to export LOD information that can be used by other tools and engines.

#### 6.4.2 MSFT_lod Extension Specification

The MSFT_lod extension stores LOD information in nodes:

```json
{
  "nodes": [
    {
      "name": "LOD0",
      "mesh": 0,
      "extensions": {
        "MSFT_lod": {
          "ids": [1, 2, 3]
        }
      },
      "extras": {
        "MSFT_screencoverage": [0.5, 0.2, 0.05]
      }
    },
    { "name": "LOD1", "mesh": 1 },
    { "name": "LOD2", "mesh": 2 },
    { "name": "LOD3", "mesh": 3 }
  ],
  "extensionsUsed": ["MSFT_lod"]
}
```

#### 6.4.3 Requirements

| Requirement | Priority | Description |
|-------------|----------|-------------|
| **EXP-001** | P0 | Export THREE.LOD objects using MSFT_lod extension |
| **EXP-002** | P0 | Include screen coverage values in extras |
| **EXP-003** | P0 | Support both .gltf and .glb formats |
| **EXP-004** | P1 | Option to include/exclude LOD meshes |
| **EXP-005** | P1 | Mesh deduplication (share identical meshes) |
| **EXP-006** | P2 | KTX2 texture compression per LOD level |

#### 6.4.4 API Design

```javascript
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLODExtension } from 'three/addons/exporters/GLTFLODExtension.js';

const exporter = new GLTFExporter();
exporter.register(writer => new GLTFLODExtension(writer));

// Export scene containing LOD objects
const gltf = await exporter.parseAsync(scene, {
    binary: true,
    lodScreenCoverage: [0.5, 0.2, 0.05]  // Optional screen coverage hints
});
```

---

### 6.5 Auto-assign Based on Camera Distance

#### 6.5.1 Overview

Enhance the LOD workflow with utilities for automatic distance threshold calculation based on mesh size and desired screen coverage.

#### 6.5.2 Requirements

| Requirement | Priority | Description |
|-------------|----------|-------------|
| **AUT-001** | P0 | Calculate distance from mesh bounds and screen coverage |
| **AUT-002** | P0 | Provide presets (performance, quality, balanced) |
| **AUT-003** | P1 | Account for camera FOV in calculations |
| **AUT-004** | P1 | Support orthographic cameras |
| **AUT-005** | P2 | Dynamic LOD adjustment based on frame rate |

#### 6.5.3 API Design

```javascript
import { LODDistanceCalculator } from 'three/addons/lod/LODDistanceCalculator.js';

const calculator = new LODDistanceCalculator(camera);

// Calculate distances based on screen coverage percentages
const distances = calculator.calculateDistances(mesh, {
    screenCoverage: [0.5, 0.2, 0.1, 0.05]  // % of screen height
});
// Returns: [0, 50, 125, 250, 500] (distance values)

// Apply to LOD object
calculator.applyDistances(lodObject, distances);

// Use presets
const distances = calculator.calculateDistances(mesh, { preset: 'performance' });
const distances = calculator.calculateDistances(mesh, { preset: 'quality' });
const distances = calculator.calculateDistances(mesh, { preset: 'balanced' });
```

---

## 7. Technical Architecture

### 7.1 System Overview

```
┌─────────────────────────────────────────────────────────────────────┐
│                        LOD Generator System                         │
├─────────────────────────────────────────────────────────────────────┤
│                                                                     │
│  ┌─────────────────┐    ┌─────────────────┐    ┌─────────────────┐ │
│  │  QEMSimplifier  │◄───│   LODGenerator  │───►│  LODManager     │ │
│  │                 │    │                 │    │                 │ │
│  │  - Quadric calc │    │  - Multi-level  │    │  - Distance calc│ │
│  │  - Edge collapse│    │  - Worker pool  │    │  - Auto-assign  │ │
│  │  - UV preserve  │    │  - Caching      │    │  - Presets      │ │
│  └─────────────────┘    └────────┬────────┘    └─────────────────┘ │
│                                  │                                  │
│                                  ▼                                  │
│                         ┌─────────────────┐                         │
│                         │   THREE.LOD     │                         │
│                         │   (existing)    │                         │
│                         └────────┬────────┘                         │
│                                  │                                  │
│         ┌────────────────────────┴────────────────────────┐         │
│         ▼                        ▼                        ▼         │
│  ┌─────────────────┐    ┌─────────────────┐    ┌─────────────────┐ │
│  │ GLTFLODExtension│    │ EditorLODPanel  │    │  LODPreview     │ │
│  │                 │    │                 │    │                 │ │
│  │ - MSFT_lod      │    │ - UI controls   │    │ - Comparison    │ │
│  │ - Export        │    │ - Sliders       │    │ - Wireframe     │ │
│  │ - Coverage      │    │ - Generation    │    │ - Stats         │ │
│  └─────────────────┘    └─────────────────┘    └─────────────────┘ │
│                                                                     │
└─────────────────────────────────────────────────────────────────────┘
```

### 7.2 Module Dependencies

```
QEMSimplifier.js
    └── (no dependencies, pure algorithm)

LODGenerator.js
    ├── QEMSimplifier.js
    ├── LODGeneratorWorker.js (optional)
    └── three (Mesh, BufferGeometry, LOD)

LODDistanceCalculator.js
    └── three (Camera, Box3, Vector3)

GLTFLODExtension.js
    └── three/addons/exporters/GLTFExporter.js

EditorLODPanel.js (example)
    ├── LODGenerator.js
    ├── LODDistanceCalculator.js
    └── editor UI components
```

### 7.3 Web Worker Architecture

For large meshes, simplification runs in a Web Worker:

```javascript
// Main thread
const generator = new LODGenerator({ workerEnabled: true });
const lod = await generator.generateAsync(mesh, config);

// Worker thread (LODGeneratorWorker.js)
self.onmessage = ({ data }) => {
    const { geometry, config } = data;
    const simplifier = new QEMSimplifier();
    
    const results = config.levels.map((level, i) => {
        const simplified = simplifier.simplify(geometry, level);
        self.postMessage({ type: 'progress', level: i, progress: 1 });
        return simplified;
    });
    
    self.postMessage({ type: 'complete', geometries: results });
};
```

---

## 8. API Design

### 8.1 Complete API Reference

#### QEMSimplifier

```typescript
class QEMSimplifier {
    constructor();
    
    /**
     * Simplify geometry to target ratio
     * @param geometry - Source BufferGeometry
     * @param options - Simplification options
     * @returns Simplified BufferGeometry
     */
    simplify(geometry: BufferGeometry, options: SimplifyOptions): BufferGeometry;
    
    /**
     * Simplify to exact triangle count
     */
    simplifyToTriangleCount(geometry: BufferGeometry, targetCount: number): BufferGeometry;
    
    /**
     * Get statistics from last simplification
     */
    getStats(): SimplifyStats;
    
    /**
     * Dispose internal resources
     */
    dispose(): void;
}

interface SimplifyOptions {
    ratio?: number;              // 0.0 - 1.0, target triangle ratio
    preserveBoundary?: boolean;  // Protect boundary edges
    preserveUVSeams?: boolean;   // Protect UV seam edges
    agressiveness?: number;      // 1-10, higher = faster but lower quality
    maxIterations?: number;      // Max iterations per pass
    targetError?: number;        // Stop when error exceeds this
}

interface SimplifyStats {
    originalVertices: number;
    originalTriangles: number;
    finalVertices: number;
    finalTriangles: number;
    ratio: number;
    timeTaken: number;           // milliseconds
    maxError: number;
}
```

#### LODGenerator

```typescript
class LODGenerator {
    constructor(options?: GeneratorOptions);
    
    /**
     * Generate LOD object synchronously
     */
    generate(mesh: Mesh, config?: LODConfig): LOD;
    
    /**
     * Generate LOD object asynchronously (supports worker)
     */
    generateAsync(mesh: Mesh, config?: LODConfig): Promise<LOD>;
    
    /**
     * Generate geometries only (no LOD object)
     */
    generateGeometries(geometry: BufferGeometry, config?: LODConfig): BufferGeometry[];
    
    /**
     * Cancel ongoing async generation
     */
    cancel(): void;
    
    /**
     * Dispose resources and terminate workers
     */
    dispose(): void;
}

interface GeneratorOptions {
    workerEnabled?: boolean;
    workerCount?: number;        // Default: navigator.hardwareConcurrency
    cacheEnabled?: boolean;
}

interface LODConfig {
    levels?: LODLevel[];
    hysteresis?: number;         // 0.0 - 1.0, default 0.05
    preserveBoundary?: boolean;
    preserveUVSeams?: boolean;
    onProgress?: (level: number, progress: number) => void;
}

interface LODLevel {
    ratio: number;               // 0.0 - 1.0
    distance: number;            // World units
}
```

#### LODDistanceCalculator

```typescript
class LODDistanceCalculator {
    constructor(camera: Camera);
    
    /**
     * Calculate optimal distances for screen coverage targets
     */
    calculateDistances(mesh: Mesh, options: DistanceOptions): number[];
    
    /**
     * Apply calculated distances to LOD object
     */
    applyDistances(lod: LOD, distances: number[]): void;
    
    /**
     * Get preset configurations
     */
    getPreset(name: 'performance' | 'quality' | 'balanced'): DistanceOptions;
}

interface DistanceOptions {
    screenCoverage?: number[];   // Target screen coverage per level
    preset?: 'performance' | 'quality' | 'balanced';
    minDistance?: number;
    maxDistance?: number;
}
```

#### GLTFLODExtension

```typescript
class GLTFLODExtension {
    name: string;  // 'MSFT_lod'
    
    constructor(writer: GLTFWriter);
    
    /**
     * Write LOD node data
     */
    writeNode(object: Object3D, nodeDef: object): void;
    
    /**
     * Called after all nodes processed
     */
    afterParse(input: Object3D | Object3D[]): void;
}
```

---

## 9. File Structure

All files are located under `examples/jsm/` to maintain the standalone constraint:

```
examples/
├── jsm/
│   ├── modifiers/
│   │   ├── QEMSimplifier.js          # QEM mesh simplification algorithm
│   │   └── SimplifyModifier.js       # (existing, unchanged)
│   │
│   ├── lod/
│   │   ├── LODGenerator.js           # Main LOD generation class
│   │   ├── LODGeneratorWorker.js     # Web Worker for async generation
│   │   ├── LODDistanceCalculator.js  # Distance calculation utilities
│   │   └── LODPresets.js             # Preset configurations
│   │
│   ├── exporters/
│   │   ├── GLTFExporter.js           # (existing, unchanged)
│   │   └── GLTFLODExtension.js       # MSFT_lod extension plugin
│   │
│   └── editors/                       # New folder for editor components
│       ├── LODGeneratorPanel.js      # Standalone editor panel component
│       └── LODGeneratorPanel.css     # Styles for the panel
│
├── webgl_lod_generator.html           # Interactive example/tool
├── webgl_lod_export.html              # Export example
└── webgl_lod_distance.html            # Distance calculation example
```

---

## 10. User Experience (UX)

### 10.1 Workflow: Editor Integration

```
1. User loads a model in Three.js Editor
2. Selects a mesh object
3. Opens "LOD" tab in sidebar
4. Sees current mesh statistics
5. Configures LOD levels:
   - Adjusts reduction percentages via sliders
   - Sets distance thresholds
6. Clicks "Preview" to see LOD levels
7. Uses comparison view to fine-tune
8. Clicks "Generate LODs"
9. Progress bar shows generation status
10. Result is a THREE.LOD object replacing the mesh
11. Export via File > Export glTF with LODs
```

### 10.2 Workflow: Programmatic API

```javascript
// 1. Load model
const gltf = await loader.loadAsync('model.glb');
const mesh = gltf.scene.getObjectByName('Character');

// 2. Generate LODs
const generator = new LODGenerator();
const lod = await generator.generateAsync(mesh, {
    levels: [
        { ratio: 1.0, distance: 0 },
        { ratio: 0.5, distance: 20 },
        { ratio: 0.1, distance: 50 }
    ]
});

// 3. Replace mesh with LOD in scene
mesh.parent.add(lod);
lod.position.copy(mesh.position);
mesh.parent.remove(mesh);

// 4. Auto-update happens during render
renderer.setAnimationLoop(() => {
    // LOD.update() called automatically by renderer
    renderer.render(scene, camera);
});

// 5. Export with LODs
const exporter = new GLTFExporter();
exporter.register(writer => new GLTFLODExtension(writer));
const binary = await exporter.parseAsync(scene, { binary: true });
```

### 10.3 Error Handling

| Error | Handling |
|-------|----------|
| Non-mesh object selected | Show warning, disable controls |
| Geometry too complex (>1M triangles) | Suggest worker mode, show warning |
| Worker not supported | Fall back to main thread |
| Export fails | Show error message with details |
| Generation cancelled | Clean up partial results |

---

## 11. Performance Requirements

### 11.1 Simplification Performance

| Mesh Size | Max Time (Main Thread) | Max Time (Worker) |
|-----------|------------------------|-------------------|
| 1K triangles | 50ms | 30ms |
| 10K triangles | 200ms | 100ms |
| 100K triangles | 2000ms | 1000ms |
| 1M triangles | 20000ms | 10000ms |

### 11.2 Memory Requirements

| Operation | Memory Overhead |
|-----------|-----------------|
| QEM simplification | 3x original geometry size |
| LOD generation (3 levels) | 1.7x original (1.0 + 0.5 + 0.2) |
| Worker transfer | +1x for serialization |

### 11.3 Runtime Performance

- LOD switching overhead: < 0.1ms per LOD object
- Distance calculation: < 0.01ms per LOD object
- No memory leaks after disposing generated geometries

---

## 12. Testing Strategy

### 12.1 Unit Tests

| Test Suite | Coverage |
|------------|----------|
| QEMSimplifier | Quadric calculation, edge collapse, UV preservation |
| LODGenerator | Level generation, configuration, caching |
| LODDistanceCalculator | Distance formulas, presets |
| GLTFLODExtension | MSFT_lod output format |

### 12.2 Integration Tests

- Load model → Generate LODs → Export glTF → Re-import → Verify LODs
- Editor panel interaction flow
- Worker communication and cancellation

### 12.3 Visual Tests

- Side-by-side comparison of original vs. simplified at various ratios
- Screen coverage verification
- UV mapping preservation checks
- Boundary preservation verification

### 12.4 Performance Tests

- Benchmark simplification time across mesh sizes
- Memory usage profiling
- Worker vs. main thread comparison

---

## 13. Success Metrics

### 13.1 Quantitative Metrics

| Metric | Target | Measurement |
|--------|--------|-------------|
| Simplification quality | PSNR > 40dB at 50% reduction | Automated visual comparison |
| Performance | Meet table in 11.1 | Benchmark suite |
| Memory | No growth over time | Memory profiler |
| Adoption | 1000+ weekly npm downloads | npm stats (after release) |

### 13.2 Qualitative Metrics

- Positive community feedback on Three.js forums/Discord
- Editor integration requests from users
- Feature requests for extensions (good sign of usage)

---

## 14. Future Considerations

### 14.1 Potential Enhancements

| Feature | Description | Priority |
|---------|-------------|----------|
| GPU Simplification | WebGPU compute shader implementation | Medium |
| Skeletal LOD | Reduce bone count for distant characters | Low |
| Imposters | Billboard LOD for extreme distances | Medium |
| Streaming | Progressive mesh loading | High |
| AI-Enhanced | ML-based importance sampling | Low |

### 14.2 Integration Opportunities

- **react-three-fiber**: HOC for automatic LOD generation
- **Three.js Editor**: Native integration (requires editor changes)
- **glTF-Transform**: CLI tool for batch LOD generation

### 14.3 Standards Tracking

- Monitor KHR_mesh_quantization for potential LOD integration
- Track glTF 2.1 LOD proposals
- Consider MPEG-I Visual LOD standards

---

## Appendix A: QEM Algorithm Pseudocode

```
function computeQuadric(vertex):
    Q = 0 (4x4 zero matrix)
    for each face f adjacent to vertex:
        plane = f.normal (a, b, c), d = -dot(f.normal, f.vertex)
        Kp = outerProduct([a,b,c,d], [a,b,c,d])
        Q += Kp
    return Q

function computeEdgeError(v1, v2):
    Q = v1.quadric + v2.quadric
    // Solve for optimal position v̄
    // v̄ = Q^(-1) * [0,0,0,1]ᵀ (if Q invertible)
    // else v̄ = midpoint(v1, v2)
    error = v̄ᵀ * Q * v̄
    return { error, position: v̄ }

function simplify(mesh, targetRatio):
    // Initialize
    for each vertex v in mesh:
        v.quadric = computeQuadric(v)
    
    heap = MinHeap()
    for each edge e in mesh:
        e.cost = computeEdgeError(e.v1, e.v2)
        heap.insert(e)
    
    targetCount = mesh.triangleCount * targetRatio
    
    // Collapse edges
    while mesh.triangleCount > targetCount:
        edge = heap.extractMin()
        if edge.isValid():
            newVertex = collapseEdge(edge)
            newVertex.quadric = edge.v1.quadric + edge.v2.quadric
            
            // Update affected edges
            for each edge e adjacent to newVertex:
                e.cost = computeEdgeError(e.v1, e.v2)
                heap.update(e)
    
    return mesh
```

---

## Appendix B: MSFT_lod Extension Example

```json
{
  "asset": { "version": "2.0" },
  "extensionsUsed": ["MSFT_lod"],
  "scene": 0,
  "scenes": [{ "nodes": [0] }],
  "nodes": [
    {
      "name": "Character_LOD0",
      "mesh": 0,
      "extensions": {
        "MSFT_lod": { "ids": [1, 2, 3] }
      },
      "extras": {
        "MSFT_screencoverage": [0.5, 0.2, 0.05]
      }
    },
    { "name": "Character_LOD1", "mesh": 1 },
    { "name": "Character_LOD2", "mesh": 2 },
    { "name": "Character_LOD3", "mesh": 3 }
  ],
  "meshes": [
    { "name": "mesh_lod0", "primitives": [{ "attributes": { "POSITION": 0 }, "indices": 1 }] },
    { "name": "mesh_lod1", "primitives": [{ "attributes": { "POSITION": 2 }, "indices": 3 }] },
    { "name": "mesh_lod2", "primitives": [{ "attributes": { "POSITION": 4 }, "indices": 5 }] },
    { "name": "mesh_lod3", "primitives": [{ "attributes": { "POSITION": 6 }, "indices": 7 }] }
  ]
}
```

---

## Appendix C: References

1. **Garland, M., & Heckbert, P. S. (1997)**. Surface Simplification Using Quadric Error Metrics. *SIGGRAPH '97*.

2. **Melax, S. (1998)**. A Simple, Fast, and Effective Polygon Reduction Algorithm. *Game Developer Magazine*.

3. **Microsoft (2018)**. MSFT_lod Extension Specification. *glTF Extensions Repository*.

4. **Khronos Group**. glTF 2.0 Specification. *https://www.khronos.org/gltf/*

5. **Three.js Documentation**. LOD Class. *https://threejs.org/docs/#api/en/objects/LOD*

---

**Document History**

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 1.0 | Nov 2024 | - | Initial draft |

---

*End of Document*

