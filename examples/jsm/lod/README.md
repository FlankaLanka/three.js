# LOD Generator for Three.js

Automatic Level of Detail (LOD) generation system for Three.js using Quadric Error Metric (QEM) mesh simplification.

## Features

- **QEM Mesh Simplification**: High-quality mesh reduction using the Quadric Error Metric algorithm
- **Runtime LOD Generation**: Generate multiple LOD levels from a single source mesh
- **Distance Calculator**: Automatic LOD distance calculation based on screen coverage
- **glTF Export**: Export LOD meshes using the MSFT_lod extension
- **Standalone Module**: Works without any modifications to Three.js core files

## Installation

The LOD Generator is included in the Three.js examples/addons. Simply import from:

```js
import { LODGenerator } from 'three/addons/lod/LODGenerator.js';
import { LODDistanceCalculator } from 'three/addons/lod/LODDistanceCalculator.js';
import { QEMSimplifier } from 'three/addons/modifiers/QEMSimplifier.js';
import { GLTFLODExtension } from 'three/addons/exporters/GLTFLODExtension.js';
```

## Quick Start

### Basic LOD Generation

```js
import * as THREE from 'three';
import { LODGenerator } from 'three/addons/lod/LODGenerator.js';

// Load your mesh
const mesh = new THREE.Mesh(geometry, material);

// Create generator
const generator = new LODGenerator();

// Generate LOD with default settings
const lod = generator.generate(mesh);

// Add to scene
scene.add(lod);
```

### Custom LOD Levels

```js
const lod = generator.generate(mesh, {
    levels: [
        { ratio: 1.0, distance: 0 },     // LOD0: Original
        { ratio: 0.5, distance: 50 },    // LOD1: 50% triangles
        { ratio: 0.25, distance: 100 },  // LOD2: 25% triangles
        { ratio: 0.1, distance: 200 }    // LOD3: 10% triangles
    ],
    hysteresis: 0.05,
    preserveBoundary: true,
    preserveUVSeams: true
});
```

### Auto-Calculate Distances

```js
import { LODDistanceCalculator } from 'three/addons/lod/LODDistanceCalculator.js';

const calculator = new LODDistanceCalculator(camera);

// Use presets: 'performance', 'balanced', 'quality'
calculator.autoAssign(lod, { preset: 'balanced' });

// Or calculate custom distances
const distances = calculator.calculateDistances(mesh, {
    screenCoverage: [0.5, 0.2, 0.1, 0.05]
});
calculator.applyDistances(lod, distances);
```

### Direct Mesh Simplification

```js
import { QEMSimplifier } from 'three/addons/modifiers/QEMSimplifier.js';

const simplifier = new QEMSimplifier();

// Simplify to 50% of original triangles
const simplified = simplifier.simplify(geometry, { ratio: 0.5 });

// Or simplify to specific triangle count
const simplified = simplifier.simplifyToTriangleCount(geometry, 5000);

// Get statistics
const stats = simplifier.getStats();
console.log(`Reduced from ${stats.originalTriangles} to ${stats.finalTriangles} triangles`);
```

### Export with MSFT_lod Extension

```js
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLODExtension } from 'three/addons/exporters/GLTFLODExtension.js';

const exporter = new GLTFExporter();
exporter.register(writer => new GLTFLODExtension(writer));

exporter.parse(lod, (gltf) => {
    // gltf now contains MSFT_lod extension data
    download(gltf);
}, { binary: true });
```

## API Reference

### QEMSimplifier

Mesh simplification using Quadric Error Metrics.

#### Methods

- `simplify(geometry, options)` - Simplify geometry to target ratio
- `simplifyToTriangleCount(geometry, targetCount)` - Simplify to exact triangle count
- `getStats()` - Get statistics from last simplification
- `dispose()` - Clean up resources

#### Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| ratio | number | 0.5 | Target triangle ratio (0.0 - 1.0) |
| preserveBoundary | boolean | true | Protect mesh boundary edges |
| preserveUVSeams | boolean | true | Protect UV seam edges |
| boundaryWeight | number | 100 | Weight for boundary preservation |

### LODGenerator

High-level LOD generation from source meshes.

#### Methods

- `generate(mesh, config)` - Generate LOD object synchronously
- `generateAsync(mesh, config)` - Generate LOD object asynchronously
- `generateGeometries(geometry, config)` - Generate simplified geometries only
- `cancel()` - Cancel ongoing async generation
- `dispose()` - Clean up resources
- `static disposeLOD(lod, disposeOriginal)` - Dispose LOD and its geometries

#### Config Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| levels | Array | DEFAULT_LEVELS | Array of {ratio, distance} objects |
| hysteresis | number | 0.05 | LOD switching hysteresis |
| preserveBoundary | boolean | true | Pass to simplifier |
| preserveUVSeams | boolean | true | Pass to simplifier |
| onProgress | Function | null | Progress callback (level, progress) |

### LODDistanceCalculator

Automatic distance calculation based on screen coverage.

#### Methods

- `calculateDistances(object, options)` - Calculate distances for screen coverage targets
- `applyDistances(lod, distances)` - Apply distances to LOD object
- `autoAssign(lod, options)` - Calculate and apply in one call
- `getScreenCoverage(object, distance)` - Get screen coverage at distance
- `getPresetNames()` - Get available preset names
- `getPreset(name)` - Get preset configuration

#### Presets

- `performance` - Aggressive LOD switching (0.3, 0.1, 0.03, 0.01)
- `balanced` - Balanced quality/performance (0.5, 0.2, 0.1, 0.05)
- `quality` - Higher quality, later transitions (0.7, 0.4, 0.2, 0.1)

### GLTFLODExtension

GLTFExporter plugin for MSFT_lod extension support.

#### Usage

```js
const exporter = new GLTFExporter();
exporter.register(writer => new GLTFLODExtension(writer));
```

## Example

See `examples/webgl_lod_generator.html` for a complete interactive example with:

- Drag-and-drop model loading
- Configurable LOD levels
- Real-time preview
- glTF export with LODs

## Algorithm

The QEM simplification algorithm is based on:

> Garland, M., & Heckbert, P. S. (1997). Surface Simplification Using Quadric Error Metrics. SIGGRAPH '97.

Key features:
- Quadric error matrices for each vertex
- Edge collapse with minimum error selection
- Optimal collapse position calculation
- Boundary and UV seam preservation
- Attribute interpolation (UVs, normals, colors)

## Browser Support

Works in all browsers that support Three.js (WebGL 2.0).

## License

MIT License - Same as Three.js

