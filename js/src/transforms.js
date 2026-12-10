/*===========================================================================

    THOTH
    Model transform management

===========================================================================*/
import {TransformControls} from "./transform_controls.js";

let Transforms = {};

// Setup

Transforms.setup = () => {
    Transforms.transformStart = null;
    Transforms._eventsReady = false;
    Transforms._proxy = null;//indepedent Object3D placed at the cenmter of the model
    Transforms._activeModel = null;
    Transforms._dragStart = null;
    Transforms._dragMode = null;
};


// Normalize

Transforms._vector = (value, defaultValue) => {
    if (Array.isArray(value)) {
        return {
            x: Number(value[0] ?? defaultValue.x),
            y: Number(value[1] ?? defaultValue.y),
            z: Number(value[2] ?? defaultValue.z)
        };
    }

    if (value && typeof value === "object") {
        return {
            x: Number(value.x ?? defaultValue.x),
            y: Number(value.y ?? defaultValue.y),
            z: Number(value.z ?? defaultValue.z)
        };
    }

    return { ...defaultValue };
};

Transforms.normalize = (data = {}) => {
    const transform = data.transform || {};
    const transforms = data.transforms || data;

    return {
        translation: Transforms._vector(
            transforms.translation || transforms.position || transform.translation || transform.position,
            { x: 0, y: 0, z: 0 }
        ),
        rotation: Transforms._vector(
            transforms.rotation || transform.rotation,
            { x: 0, y: 0, z: 0 }
        )
    };
};

Transforms.fromNode = (model) => {
    if (!model) return Transforms.normalize();

    return {
        translation: {
            x: Number(model.position.x),
            y: Number(model.position.y),
            z: Number(model.position.z)
        },
        rotation: {
            x: Number(model.rotation.x),
            y: Number(model.rotation.y),
            z: Number(model.rotation.z)
        }
    };
};


// Model data

Transforms.parseModelTransform = (modelId, data = {}) => {
    const model = THOTH.SceneStore?.ensureModel(modelId);
    if (!model) return;

    const transforms = Transforms.normalize(data);
    THOTH.SceneStore.setModelField(modelId, "transforms", transforms);

    return transforms;
};

Transforms.getModelTransform = (modelId) => {
    return structuredClone(
        THOTH.SceneStore?.getModel(modelId)?.transforms || Transforms.normalize()
    );
};

Transforms.applyModelTransform = (modelId, transform) => {
    if (!modelId) return;

    const transforms = Transforms.normalize(transform);
    const model = THOTH.Models?.modelMap?.get(modelId);

    THOTH.SceneStore?.setModelField(modelId, "transforms", transforms);

    if (model) {
        model.position.set(
            transforms.translation.x,
            transforms.translation.y,
            transforms.translation.z
        );
        model.rotation.set(
            transforms.rotation.x,
            transforms.rotation.y,
            transforms.rotation.z
        );
        model.scale.set(1, 1, 1);

       // if (THOTH.transform && THOTH.transform.object === model) {
       if (THOTH.transform && THOTH.Transforms._activeModel === model){
            THOTH.transform.updateMatrixWorld(true);
            THOTH.UI?.syncTransformUI?.(model);
        }
    }

    return transforms;
};

Transforms.applyLocalModelTransform = (modelId, patch) => {
    const prevValue = Transforms.getModelTransform(modelId);
    const value = Transforms.normalize({
        ...prevValue,
        ...patch
    });

    THOTH.Ops.applyLocal(THOTH.Ops.makeOperation(
        "model.update_transform",
        {
            model_id: modelId,
            field   : Object.keys(patch || {})[0] || "transforms"
        },
        value,
        prevValue
    ));
};

Transforms.getExportData = (modelId) => {
    return Transforms.getModelTransform(modelId);
};


// Gizmo

Transforms._ensureGizmo = () => {
    if (THOTH.transform) return THOTH.transform;

    THOTH.transform = new TransformControls(
        ATON.Nav._camera,
        ATON._renderer.domElement
    );

    const gizmoNode = new ATON.Node("transformGizmo");
    ATON._mainRoot.add(gizmoNode);
    gizmoNode.add(THOTH.transform);

    return THOTH.transform;
};

Transforms.setupGizmoEvents = () => {
    if (Transforms._eventsReady || !THOTH.transform) return;

    THOTH.transform.addEventListener("dragging-changed", (event) => {
        ATON.Nav._controls.enabled = !event.value;
    });

    THOTH.transform.addEventListener("mouseDown", () => {

    const model = Transforms._activeModel;
    const proxy = Transforms._proxy;

    if (!model || !proxy) return;

    const mode = THOTH.transform.getMode();

    Transforms._dragMode = mode;

    // Save original model and proxy transforms
    Transforms.transformStart = Transforms.fromNode(model);

    Transforms._dragStart = {
        modelPosition: model.position.clone(),
        modelQuaternion: model.quaternion.clone(),

        proxyPosition: proxy.position.clone(),
        proxyQuaternion: proxy.quaternion.clone()
    };
});


    THOTH.transform.addEventListener("change", () => {

    const model = Transforms._activeModel;
    const proxy = Transforms._proxy;
    const start = Transforms._dragStart;

    if (!model || !proxy || !start) return;

    const mode = Transforms._dragMode;

    if (mode === "translate") {

        // Calculate proxy movement
        const delta = proxy.position.clone()
            .sub(start.proxyPosition);

        // Apply the same movement to the model
        model.position.copy(start.modelPosition)
            .add(delta);

    }

    else if (mode === "rotate") {

        // Calculate rotation difference
        const deltaRotation = proxy.quaternion.clone()
            .multiply(start.proxyQuaternion.clone().invert());

        // Rotate model position around the pivot
        const offset = start.modelPosition.clone()
            .sub(start.proxyPosition);

        offset.applyQuaternion(deltaRotation);

        model.position.copy(start.proxyPosition)
            .add(offset);

        // Apply rotation to the model itself
        model.quaternion.copy(deltaRotation)
            .multiply(start.modelQuaternion);
    }

    model.updateMatrixWorld(true);

    THOTH.UI?.syncTransformUI?.(model);
});


    THOTH.transform.addEventListener("mouseUp", () => {

   const model = Transforms._activeModel;

    if (!model || !Transforms.transformStart) return;

    const modelId = model.name;
    const mode = Transforms._dragMode;

    const prevValue = Transforms.getModelTransform(modelId);
    const nextValue = Transforms.fromNode(model);

    if (mode === "scale") {
        model.scale.set(1, 1, 1);
    }
    else {

        // Translation changes during both translation and rotation
        const fields = mode === "rotate"
            ? ["translation", "rotation"]
            : ["translation"];

        let currentValue = prevValue;

        for (const field of fields) {

            const value = {
                ...currentValue,
                [field]: nextValue[field]
            };

            const startValue = {
                ...currentValue,
                [field]: Transforms.transformStart[field]
            };

            // Commit through existing collaborative operations
            THOTH.Ops.applyLocal(THOTH.Ops.makeOperation(
                "model.update_transform",
                {
                    model_id: modelId,
                    field: field
                },
                value,
                startValue
            ));

            currentValue = value;
        }
    }

    THOTH.UI?.syncTransformUI?.(model);

    Transforms.transformStart = null;
    Transforms._dragStart = null;
    Transforms._dragMode = null;
});

    /*
    THOTH.transform.addEventListener("mouseDown", () => {
        const obj = THOTH.transform.object;
        if (!obj) return;

        if (THOTH.transform.getMode() === "scale") {
            obj.scale.set(1, 1, 1);
            THOTH.transform.setMode("translate");
        }
        Transforms.transformStart = Transforms.fromNode(obj);
    });

    THOTH.transform.addEventListener("change", () => {
        const obj = THOTH.transform.object;
        if (!obj) return;

        if (THOTH.transform.getMode() === "scale") {
            obj.scale.set(1, 1, 1);
            THOTH.transform.setMode("translate");
        }
        THOTH.UI.syncTransformUI(obj);
    });

    THOTH.transform.addEventListener("mouseUp", () => {
        const obj = THOTH.transform.object;
        if (!obj || !Transforms.transformStart) return;

        const modelId = obj.name;
        const mode = THOTH.transform.getMode();
        const prevValue = Transforms.getModelTransform(modelId);
        const nextValue = Transforms.fromNode(obj);

        if (mode === "scale") {
            obj.scale.set(1, 1, 1);
            THOTH.transform.setMode("translate");
            THOTH.transform.updateMatrixWorld(true);
            THOTH.UI?.syncTransformUI?.(obj);
            Transforms.transformStart = null;
            return;
        }

        let field = "transforms";
        if (mode === "translate") field = "translation";
        if (mode === "rotate") field = "rotation";

        const value = {
            ...prevValue,
            [field]: nextValue[field]
        };
        const startValue = {
            ...prevValue,
            [field]: Transforms.transformStart[field]
        };

        THOTH.Ops.applyLocal(THOTH.Ops.makeOperation(
            "model.update_transform",
            {
                model_id: modelId,
                field   : field
            },
            value,
            startValue
        ));

        Transforms.transformStart = null;
    });

    Transforms._eventsReady = true;
    */
};

Transforms.getGeometryCenter = (model) => {
    const center = new THREE.Vector3();
    const vertex = new THREE.Vector3();
    let count = 0;

    model.updateMatrixWorld(true);

    model.traverse((child) => {
        if (!child.isMesh || !child.geometry?.attributes?.position) return;

        const positions = child.geometry.attributes.position;

        for (let i = 0; i < positions.count; i++) {
            vertex.fromBufferAttribute(positions, i);
            vertex.applyMatrix4(child.matrixWorld);

            center.add(vertex);
            count++;
        }
    });

    if (count > 0) {
        center.divideScalar(count);
    } else {
        model.getWorldPosition(center);
    }

    return center;
};

Transforms.attachGizmo = (modelId) => {

    const model = THOTH.Models?.modelMap?.get(modelId);

    if (!model) {
        console.warn("Model not found");
        return;
    }

    const transform = Transforms._ensureGizmo();
    Transforms.setupGizmoEvents();

    if (transform.getMode() === "scale") {
        transform.setMode("translate");
    }

    // Create proxy only once
    if (!Transforms._proxy) {
        Transforms._proxy = new THREE.Object3D();
    }

    const proxy = Transforms._proxy;

    // Keep proxy in the same parent coordinate system as the model
    const parent = model.parent || ATON._mainRoot;

    if (proxy.parent !== parent) {
        proxy.parent?.remove(proxy);
        parent.add(proxy);
    }

    // Calculate geometric center in world coordinates
    const center = Transforms.getGeometryCenter(model);

    // Convert center into parent-local coordinates
    parent.updateMatrixWorld(true);
    parent.worldToLocal(center);

    // Position proxy at the center
    proxy.position.copy(center);

    // Reset proxy rotation
    proxy.rotation.set(0, 0, 0);
    proxy.scale.set(1, 1, 1);

    proxy.updateMatrixWorld(true);

    // Remember the actual model
    Transforms._activeModel = model;

    // Attach controls to proxy, NOT model
    transform.attach(proxy);

    transform.visible = true;
    transform.setSize(1);
    transform.updateMatrixWorld(true);
};
/*
Transforms.attachGizmo = (modelId) => {
    const model = THOTH.Models?.modelMap?.get(modelId);
    if (!model) {
        console.warn("model not found");
        return;
    }

    const transform = Transforms._ensureGizmo();
    Transforms.setupGizmoEvents();

    if (transform.getMode() === "scale") {
        transform.setMode("translate");
    }

    const box = new THREE.Box3().setFromObject(model);
    const center = new THREE.Vector3();
    box.getCenter(center);

    //transform.attach(model);
    transform.attach(center);


    transform.traverse(o => {
        if (o.material) {
            o.material.depthTest = false;
            o.material.transparent = false;
            o.material.opacity = 1;
        }
    });
    transform.visible = true;
    transform.setSize(1, 1, 1);
    transform.updateMatrixWorld(true);
};

Transforms.detachGizmo = () => {
    if (!THOTH.transform) return;

    THOTH.transform.detach();
    THOTH.transform.visible = false;
};

*/
Transforms.detachGizmo = () => {
    if (!THOTH.transform) return;

    THOTH.transform.detach();
    THOTH.transform.visible = false;

    Transforms._activeModel = null;
    Transforms._dragStart = null;
    Transforms.transformStart = null;
};


export default Transforms;
