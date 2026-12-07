/*===========================================================================

    THOTH
    Scene model management

===========================================================================*/
let Models = {};

// Setup

Models.setup = () => {
    // Create model map for easy access
    Models.modelMap = new Map();
    Models.tempNode = null;
    Models._pendingInitialFocusModelId = null;
    Models._hasFocusedInitialScene = false;

    ATON.on("SceneJSONLoaded", () => {
        Models._pendingInitialFocusModelId = null;
        Models._hasFocusedInitialScene = false;
    });

    ATON.on("AllNodeRequestsCompleted", () => {
        if (Models._hasFocusedInitialScene) return;
        if (!Models._pendingInitialFocusModelId) return;

        Models.focusModel(Models._pendingInitialFocusModelId, 0.5);
        Models._hasFocusedInitialScene = true;
        Models._pendingInitialFocusModelId = null;
    });
};

Models.parseModels = (models) => {
    if (models === undefined) return;

    const modelIds = Object.keys(models).filter(modelId => models[modelId]?.trash !== true);
    if (!Models._hasFocusedInitialScene && modelIds.length > 0) {
        Models._pendingInitialFocusModelId = modelIds[0];
    }

    for (const modelId of modelIds) {
        const modelData = models[modelId];

        const modelURL = THOTH.Artefacts?.getModelURL(modelId);
        const G = ATON.getOrCreateSceneNode(modelId).removeChildren();
        Models._applyCanonicalTransforms(
            THOTH.Transforms?.getModelTransform(modelId) || modelData.transforms,
            G
        );
        Models.modelMap.set(modelId, G);

        const annotations = modelData.annotations || {};

        THOTH.Selections?.parseSelections(
            modelId,
            annotations.selections ?? modelData.selections
        );
        THOTH.MSR?.parseMeasurements(
            annotations.measurements ?? modelData.measurements,
            modelId
        );
        THOTH.SemAnnotations?.parseAnnotations(
            annotations.semantic_annotations ?? modelData.semantic_annotations,
            modelId
        );

        if (modelURL) {
            G.load(Models.resolveLoadURL(modelURL), () => {
                G.attachToRoot();
                Models.onLoad(G, { sourceURL: modelURL });
            });
        }
        else {
            G.attachToRoot();
        }
    }
};

Models.onLoad = (model, options = {}) => {
    Models.setReconstructionMetalness(model, options.sourceURL);
    model.traverse(N => {
        if (N.isMesh) {
            Models.initMeshColors(N);
        }
    });

    Models.refreshModelPicking(model);
    
    THOTH.updateSceneScale(model);
    THOTH.FE.addModel(model.name);
    THOTH.updateVisibility();

    Models.focusModel(model.name, options.duration);
};


// Utils

Models.resolveLoadURL = (url) => {
    if (typeof url !== "string" || !url.startsWith("/") || url.startsWith("//")) return url;
    return new URL(url, window.location.href).href;
};

Models.setReconstructionMetalness = (model, sourceURL) => {
    if (typeof sourceURL !== "string") return;
    try {
        const page = new URL(window.location.href);
        const asset = new URL(sourceURL, page);
        if (asset.origin !== page.origin ||
            !asset.pathname.startsWith("/hestia/storage/reconstructions/") ||
            !asset.pathname.toLowerCase().endsWith(".glb")) return;
    }
    catch {
        return;
    }

    model.traverse(node => {
        if (!node.isMesh) return;
        for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
            if (material && "metalness" in material) material.metalness = 0;
        }
    });
};

Models.getModelURL = (modelName) => {
    if (!modelName) return;

    const model = Models.modelMap.get(modelName);
    if (model === undefined) {
        return THOTH.Artefacts?.getModelURL(modelName);
    }
    
    const url = Object.keys(model._reqURLs || {})[0];
    return url;
};

Models.getParent = (object) => {
    let parent = object?.parent;

    while (parent) {
        if (parent.type !== "Mesh" && parent.type !== "Group" && parent.type !== "Object3D") {
            return parent.name;
        }
        parent = parent.parent;
    }

    return null;
};

Models.getModelMeshes = (modelName) => {
    if (!modelName) return;
    const model = Models.modelMap.get(modelName);
    if (model === undefined) return;
    
    const meshes = new Map()
    model.traverse(N => {
        if (N.isMesh && N.name !== "") {
            meshes.set(N.name, N);
        }
    })
    return meshes;
};

Models.focusModel = (modelName, duration = 0.5) => {
    if (!modelName) return false;

    const model = Models.modelMap.get(modelName) || ATON.getSceneNode(modelName);
    if (!model || !ATON.Nav?.requestPOVbyNode) return false;

    ATON.Nav.requestPOVbyNode(model, duration);
    ATON.focusOn3DView?.();
    return true;
};

Models._applyCanonicalTransforms = (transforms = {}, model) => {
    const normalized = THOTH.Transforms.normalize(transforms);
    const translation = normalized.translation;
    const rotation = normalized.rotation;

    model.position.set(translation.x, translation.y, translation.z);
    model.rotation.set(rotation.x, rotation.y, rotation.z);
    model.scale.set(1, 1, 1);
};

Models.refreshModelPicking = (model) => {
    if (!model || !ATON.Utils?.updatePickGraph) return;

    const refresh = () => {
        if (!model.parent) return;

        ATON.Utils.updatePickGraph(model, model.type);
    };

    if (model.parent) {
        refresh();
        return;
    }

    const requestFrame = globalThis.requestAnimationFrame ||
        ((callback) => setTimeout(callback, 0));
    requestFrame(refresh);
};


// Model Management

Models.addModelFromURL = (modelURL, modelId, options = {}) => {
    if (!modelURL) return;

    // modelURL can act as modelName
    const modelName = modelId || modelURL.split('/').filter(Boolean).pop();
    THOTH.Artefacts?.parseModelArtefact(modelName, {
        gltf_file: modelURL
    });
    
    if (ATON.getSceneNode(modelName) !== undefined) {
        Models.resurrectModel(modelName);
        return;
    }

    // Create node
    const N = ATON.createSceneNode(modelName);
    ATON.SceneHub._applyJSONTransformToNode(modelName, N);

    N.load(Models.resolveLoadURL(modelURL), () => {
        N.attachToRoot();
        Models.onLoad(N, {
            focus    : options.focus === true,
            duration : options.duration,
            sourceURL: modelURL
        });
    });

    Models.modelMap.set(modelName, N);
};

Models.deleteModel = (modelName) => {
    if (!modelName) return;

    const model = Models.modelMap.get(modelName);
    THOTH.SceneStore?.deleteModel(modelName);
    
    // Dettach node
    if (model?.parent) model.parent.remove(model);
    
    // Update FE
    THOTH.FE.deleteModel(modelName);
};

Models.resurrectModel = (modelName) => {
    if (!modelName) return;

    // Reattach to root
    const model = Models.modelMap.get(modelName);
    const storeModel = THOTH.SceneStore?.getModel(modelName);
    if (storeModel) storeModel.trash = false;
    model.attachToRoot();
    
    // Update FE
    THOTH.FE.addModel(modelName);
};

Models.initMeshColors = (mesh) => {
    // Bounds Tree
    if (!mesh.geometry.boundsTree) {
        mesh.geometry.computeBoundsTree();
    }

    // Color properties for face selection
    mesh.material.vertexColors = true;
    mesh.material.needsUpdate  = true;

    // Always initialize vertex colors to white (0xffffff) so black COLOR_0 attributes don't darken textures
    const count = mesh.geometry.attributes.position.count;
    const colorArray = new Float32Array(count * 3);
    colorArray.fill(1.0); // 1.0 = white (r=1, g=1, b=1)
    mesh.geometry.setAttribute('color', new THREE.BufferAttribute(colorArray, 3));
};

Models.showWireframe = (modelId) => {

    const model = Models.modelMap.get(modelId);

    if (!model) {
        console.warn("Model not found:", modelId);
        return false;
    }

    model.userData = model.userData || {};

    const enable = !model.userData.wireframe;
    const wireframeMaterial = ATON.MatHub.materials.wireframe;

    model.traverse((mesh) => {

        if (!mesh.isMesh) return;

        // Exclude measurement objects
        if (mesh.userData?.thothMarker === "measurement-point") return;

        if (enable) {

            if (mesh.userData.thothOriginalMaterial === undefined) {
                mesh.userData.thothOriginalMaterial = mesh.material;
            }

            mesh.material = Array.isArray(mesh.material)
                ? mesh.material.map(() => wireframeMaterial.clone())
                : wireframeMaterial.clone();

        } else {

            if (mesh.userData.thothOriginalMaterial !== undefined) {

                mesh.material = mesh.userData.thothOriginalMaterial;

                delete mesh.userData.thothOriginalMaterial;
            }
        }
    });

    model.userData.wireframe = enable;

    return enable;
};


// Visibility

Models.showModelMeshes = (modelName) => {
    if (modelName === undefined) return;
    
    const meshes = Models.getModelMeshes(modelName);
    const model  = Models.modelMap.get(modelName);
    
    if (meshes === undefined) return;
    
    for (const [, mesh] of meshes) {
        mesh.visible = true;
    }
    model.visible = true;
}; 

Models.hideModelMeshes = (modelName) => {
    if (modelName === undefined) return;
    
    const meshes = Models.getModelMeshes(modelName);
    const model  = Models.modelMap.get(modelName);
    
    if (meshes === undefined) return;
    
    for (const [, mesh] of meshes) {
        mesh.visible = false;
    }
    model.visible = false;
};

Models.toggleVisibility = (modelName) => {
    if (modelName === undefined) return;

    const model = Models.modelMap.get(modelName);

    if (model === undefined) return;

    if (model.visible) {
        Models.hideModelMeshes(modelName);
        model.visible = false;
    }
    else {
        Models.showModelMeshes(modelName);
        model.visible = true;
    }

    THOTH.FE?.refreshSceneTree?.();
};  


Models.deactivateTransformControls = () => {
    THOTH.Transforms?.detachGizmo();
};

export default Models;
