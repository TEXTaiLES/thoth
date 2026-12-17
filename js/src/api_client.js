/*===========================================================================

    THOTH
    API client

===========================================================================*/
let API = {};

API.localEndpoints = {
    geodesic_exact: {
        endpoint_url  : "/api/v2/geodesic/exact",
        methods       : ["POST"],
        timeout_seconds: 120
    },
    geodesic_load: {
        endpoint_url  : "/api/v2/geodesic/load",
        methods       : ["POST"],
        timeout_seconds: 120
    },
    geodesic_heat: {
        endpoint_url  : "/api/v2/geodesic/heat",
        methods       : ["POST"],
        timeout_seconds: 120
    },
    geodesic_heat_load: {
        endpoint_url  : "/api/v2/geodesic/heat_load",
        methods       : ["POST"],
        timeout_seconds: 120
    }
};

API.endpointNames = [
    "scene",
    "list_models",
    "glb_model",
    "artefact_data",
    "list_schemas",
    "schema",
    "metadata",
    "list_rgb_images",
    "rgb_image",
    "list_multispectral_images",
    "multispectral_image",
    "artefact_multispectral_images",
    "multispectral_image_preview",
    "list_sensors",
    "sensor",
    "echoes",
    "authentication",
    "geodesic_exact",
    "geodesic_load",
    "geodesic_heat",
    "geodesic_heat_load"
];

API.setup = (config = {}, options = {}) => {
    API.config = config;
    API.options = options;
    API.endpoints = {};

    const configuredEndpoints =
        config.endpoints ||
        config.apiEndpoints ||
        config.api?.endpoints ||
        {};

    for (const name of API.endpointNames) {
        API.endpoints[name] = configuredEndpoints[name] || config[name] || API.localEndpoints[name];
    }
};

API.hasEndpoint = (name) => {
    return Boolean(API.getEndpoint(name));
};

API.supports = (name, method = "GET") => {
    const endpoint = API.getEndpointConfig(name);
    if (!endpoint) return false;
    if (typeof endpoint === "string") return true;
    if (!Array.isArray(endpoint.methods)) return true;
    return endpoint.methods.includes(String(method).toUpperCase());
};

API.getEndpoint = (name) => {
    const endpoint = API.getEndpointConfig(name);

    return endpoint?.endpoint_url || endpoint;
};

API.getEndpointConfig = (name) => {
    const endpoint = API.endpoints?.[name];
    if (!endpoint) return undefined;

    if (API.localEndpoints[name]) return endpoint;
    if (API.config?.use_endpoints !== true) return undefined;

    if (typeof endpoint === "string") return endpoint;
    if (endpoint.enabled !== true) return undefined;
    if (!endpoint.endpoint_url) return undefined;

    return endpoint;
};

API.get = (name, params = {}) => {
    return API._request(name, {
        method: "GET",
        params: params
    });
};

API.post = (name, body = {}) => {
    return API._request(name, {
        method: "POST",
        body: body
    });
};

API.put = (name, body = {}) => {
    return API._request(name, {
        method: "PUT",
        body: body
    });
};

API.patch = (name, body = {}) => {
    return API._request(name, {
        method: "PATCH",
        body  : body
    });
};

API.delete = (name, body = {}) => {
    return API._request(name, {
        method: "DELETE",
        body  : body
    });
};

API.withAuth = (callback, options = {}) => {
    if (!THOTH.requireAuth(options.actionName || "this action")) {
        return Promise.resolve({
            ok   : false,
            error: "Authentication required"
        });
    }

    if (!callback) return undefined;

    return callback();
};

API.listModelsFallback = (user) => {
    const aton = API.options?.aton || globalThis.ATON;
    return new Promise(resolve => {
        const username = API._getUsername(user);
        if (!username) {
            resolve({
                ok   : false,
                error: "Missing user"
            });
            return;
        }

        aton.REQ.get(
            `items/${username}/models/`,
            entries => resolve({
                ok  : true,
                data: entries
            }),
            error => resolve({
                ok   : false,
                error: error || "Error loading models"
            })
        );
    });
};

API.listModels = async (user) => {
    if (API.hasEndpoint("list_models")) {
        const response = await API.get("list_models");
        if (!response.ok) return response;
        const rows = Array.isArray(response.data)
            ? response.data
            : response.data?.artifacts || response.data?.data || [];
        const models = rows
            .map(item => API._normalizeModelEntry(item, user))
            .filter(entry => entry.id && API._isModelEntry(entry));
        return {
            ...response,
            data: API.config?.deploymentMode === "hestia" ? API._withDisplayLabels(models) : models
        };
    }

    const response = await API.listModelsFallback(user);
    if (!response.ok) return response;
    return {
        ...response,
        data: (Array.isArray(response.data) ? response.data : [])
            .map(item => API._normalizeModelEntry(item, user))
            .filter(entry => entry.id && API._isModelEntry(entry))
    };
};

API.hasPersonalSceneList = () => API.config?.deploymentMode !== "hestia";

API.supportsSceneOperation = (method = "GET") => {
    const normalizedMethod = String(method).toUpperCase();
    if (API.config?.deploymentMode !== "hestia") {
        return ["GET", "POST", "DELETE", "PATCH"].includes(normalizedMethod);
    }
    return API.supports("scene", normalizedMethod);
};

API.listScenes = async (user) => {
    if (!API.hasPersonalSceneList()) {
        return {
            ok         : false,
            unsupported: true,
            code       : "PERSONAL_SCENE_LIST_UNSUPPORTED",
            error      : "Personal HESTIA scene listing is not yet supported."
        };
    }

    const username = API._getUsername(user);
    if (!username) return { ok: false, error: "Missing authenticated username" };

    const endpoint = new URL(
        `${API.config.ATONSceneUrl}${encodeURIComponent(username)}`,
        API._baseHref()
    );
    const response = await API._requestUrl(endpoint, { method: "GET" });
    if (!response.ok) return response;

    const rows = Array.isArray(response.data) ? response.data : [];
    return {
        ...response,
        data: rows.map(API._normalizeSceneEntry).filter(entry => entry.id)
    };
};

API.createScene = async ({ name, models, collaborative = false } = {}) => {
    const title = String(name || "").trim();
    const normalizedModels = (Array.isArray(models) ? models : [])
        .map(API._normalizeSceneModel)
        .filter(Boolean);

    if (!title) return { ok: false, error: "Scene name is required" };
    if (normalizedModels.length < 1) return { ok: false, error: "Select at least one model" };

    if (API.config?.deploymentMode === "hestia") {
        if (!API.supports("scene", "POST")) {
            return { ok: false, error: "Scene creation is not supported by this deployment" };
        }
        const sceneId = API.createSceneId(title);
        const response = await API.post("scene", {
            scene_id    : sceneId,
            collaborative: collaborative === true,
            models      : normalizedModels.map(model => ({
                id      : model.id,
                title   : model.artefact.title,
                gltf_file: model.artefact.gltf_file,
                artefact: model.artefact
            }))
        });
        if (!response.ok) return response;
        return {
            ...response,
            data: {
                ...(response.data || {}),
                scene_id: response.data?.scene_id || sceneId
            }
        };
    }

    const modelMap = {};
    for (const model of normalizedModels) modelMap[model.id] = model;
    const descriptor = {
        title,
        models: modelMap,
        collaborative: collaborative === true
    };
    const endpoint = new URL(API.config.ATONSceneUrl, API._baseHref());
    const response = await API._requestUrl(endpoint, {
        method: "POST",
        body  : { data: descriptor }
    });
    if (!response.ok) return response;
    const sceneId = typeof response.data === "string"
        ? response.data
        : response.data?.scene_id || response.data?.sid;
    if (!sceneId) return { ok: false, error: "Scene creation returned no scene ID" };
    return { ...response, data: { scene_id: sceneId, content: descriptor } };
};

API.deleteScene = async (sceneId) => {
    const id = String(sceneId || "").trim();
    if (!id) return { ok: false, error: "Missing scene ID" };

    if (API.config?.deploymentMode === "hestia") {
        if (!API.supports("scene", "DELETE")) {
            return {
                ok         : false,
                unsupported: true,
                code       : "SCENE_DELETE_UNSUPPORTED",
                error      : "Scene deletion is not yet supported by HESTIA."
            };
        }
        return API._request("scene", {
            method: "DELETE",
            path  : `/${API._encodePath(id)}`
        });
    }

    const endpoint = new URL(
        `${API.config.ATONSceneUrl}${API._encodePath(id)}`,
        API._baseHref()
    );
    return API._requestUrl(endpoint, { method: "DELETE" });
};

API.createSceneId = (name) => {
    const slug = String(name || "scene")
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9_.-]+/g, "-")
        .replace(/^[._-]+|[._-]+$/g, "")
        .slice(0, 48) || "scene";
    const suffix = globalThis.crypto?.randomUUID
        ? globalThis.crypto.randomUUID().split("-")[0]
        : Math.random().toString(36).slice(2, 10);
    return `${slug}-${suffix}`;
};

API._normalizeSceneEntry = (entry = {}) => {
    if (typeof entry === "string") return { id: entry, sid: entry, title: entry, raw: entry };
    const id = entry.sid || entry.scene_id || entry.id || "";
    return {
        id: String(id),
        sid: String(id),
        title: String(entry.title || entry.name || id),
        creationDate: entry.creationDate || entry.creation_date || entry.created_at || "",
        keywords: entry.kwords || entry.keywords || {},
        cover: entry.cover || entry.cover_url || "",
        raw: entry
    };
};

API._normalizeSceneModel = (entry) => {
    if (!entry) return null;
    const normalized = entry.artefact
        ? entry
        : API._normalizeModelEntry(entry);
    const id = String(normalized.id || normalized.artifact_id || "").trim();
    const artefact = normalized.artefact || {};
    const title = String(artefact.title || normalized.title || id).trim();
    const gltfFile = artefact.gltf_file || normalized.gltf_file || normalized.url || "";
    if (!id || !gltfFile) return null;
    return {
        id,
        artefact: {
            ...artefact,
            title,
            gltf_file: gltfFile,
            description: artefact.description || "",
            owner: artefact.owner || "",
            keywords: Array.isArray(artefact.keywords) ? artefact.keywords : [],
            copyright: artefact.copyright || ""
        },
        metadata: normalized.metadata || {
            schema: { name: "puc_schema", version: "", description: "", url: "" },
            attributes: {}
        },
        transforms: normalized.transforms || {
            translation: { x: 0, y: 0, z: 0 },
            rotation: { x: 0, y: 0, z: 0 }
        },
        annotations: normalized.annotations || {},
        sensors: Array.isArray(normalized.sensors) ? normalized.sensors : []
    };
};

API.getGlbModel = async (modelName) => {
    if (!modelName) {
        return {
            ok   : false,
            error: "Missing model name"
        };
    }

    if (API.config?.deploymentMode === "hestia") {
        const response = await API.listModels();
        if (!response.ok) return response;
        const id = String(API._getModelId(modelName));
        const entry = response.data.find(model => model.id === id);
        if (!entry) return { ok: false, error: "Reconstruction GLB not found" };
        return {
            ...response,
            data: {
                ...entry.raw,
                id: entry.id,
                title: entry.title,
                gltf_file: entry.url
            }
        };
    }

    if (!API.hasEndpoint("glb_model")) {
        return {
            ok  : true,
            data: {
                image_name: modelName,
                gltf_file : modelName
            }
        };
    }

    const endpoint = API.getEndpointConfig("glb_model");
    const response = endpoint?.item_path
        ? await API._request("glb_model", {
            method: "GET",
            path: `/${encodeURIComponent(API._getModelId(modelName))}`
        })
        : await API.get("glb_model", { "artefact.Title": API._getModelId(modelName) });
    if (!response.ok) return response;

    const entry = API._normalizeModelEntry(response.data?.artifact || response.data);
    return {
        ...response,
        data: {
            ...response.data,
            id: entry.id,
            title: entry.title,
            gltf_file: entry.url
        }
    };
};

API.getArtefactData = async (artefactTitle) => {
    if (!artefactTitle) {
        return {
            ok   : false,
            error: "Missing artefact title"
        };
    }

    if (!API.hasEndpoint("artefact_data")) {
        return API.getArtefactDataFallback(artefactTitle);
    }

    const endpoint = API.getEndpointConfig("artefact_data");
    const response = endpoint?.item_path
        ? await API._request("artefact_data", {
            method: "GET",
            path: `/${encodeURIComponent(API._getModelId(artefactTitle))}`
        })
        : await API.get("artefact_data", {
            "artefact.Title": API._getModelId(artefactTitle),
            data_type: "json"
        });
    if (!response.ok || API.config?.deploymentMode !== "hestia") return response;
    return { ...response, data: API._normalizeHestiaArtefact(response.data) };
};

API.getArtefactDataFallback = async (artefactTitle) => {
    const model = THOTH.SceneStore?.getModel(artefactTitle);
    if (!model || model.trash === true) {
        return {
            ok  : true,
            data: {}
        };
    }

    return {
        ok  : true,
        data: {
            artefact_data: {
                artefact_data  : model.artefact || {},
                annotations    : {
                    "artefact.annotations": model.annotations || {}
                },
                sensorial_data : {
                    sensors: model.sensors || []
                },
                artefact_metadata: {
                    "artefact.metadata": model.metadata || {}
                }
            }
        }
    };
};

API.putArtefactData = async (artefactTitle, artefactData) => {
    if (!artefactTitle) {
        return {
            ok   : false,
            error: "Missing artefact title"
        };
    }

    if (!API.supports("artefact_data", "PUT")) {
        return {
            ok   : false,
            error: API.config?.deploymentMode === "hestia"
                ? "HESTIA persists model data through scene export"
                : "No artefact_data endpoint configured"
        };
    }

    return API.put("artefact_data", {
        "artefact.Title": artefactTitle,
        data_type       : "json",
        artefact_data   : artefactData
    });
};

// PUT /echoes/<artefact_id> on Hestia. The endpoint reads the body as an
// opaque payload and relays it to the ECHOES knowledge base; the artefact
// must have been registered on ECHOES first (POST /echoes/<artefact_id>).
API.putEchoesScene = async (artefactId, scenePayload) => {
    if (!artefactId) {
        return { ok: false, error: "Missing artefact id" };
    }

    return API._request("echoes", {
        method: "PUT",
        path: `/${encodeURIComponent(artefactId)}`,
        body: scenePayload
    });
};

API.getMetadata = async (artefactTitle) => {
    if (!API.hasEndpoint("metadata")) {
        const model = THOTH.SceneStore?.getModel(artefactTitle);
        return {
            ok  : true,
            data: model?.metadata || {}
        };
    }

    return API.get("metadata", {
        "artefact.Title": artefactTitle
    });
};

API.putMetadata = async (artefactTitle, metadata) => {
    if (!API.hasEndpoint("metadata")) {
        if (API.config?.deploymentMode === "hestia") {
            return {
                ok: false,
                error: "HESTIA persists metadata through scene export"
            };
        }
        if (artefactTitle && metadata !== undefined) {
            THOTH.SceneStore?.setModelField(artefactTitle, "metadata", metadata);
        }
        return {
            ok  : true,
            data: metadata
        };
    }

    return API.put("metadata", {
        "artefact.Title": artefactTitle,
        body            : metadata
    });
};

API.listRgbImages = async () => {
    if (API.hasEndpoint("list_rgb_images")) return API.get("list_rgb_images");

    return {
        ok  : true,
        data: []
    };
};

API.getRgbImage = async (imageName) => {
    if (API.hasEndpoint("rgb_image")) {
        return API.get("rgb_image", {
            image_name: imageName
        });
    }

    return {
        ok  : true,
        data: null
    };
};

API.listMultispectralImages = async () => {
    if (API.hasEndpoint("list_multispectral_images")) {
        return API.get("list_multispectral_images");
    }

    return {
        ok  : true,
        data: []
    };
};

// GET /artefacts/<artefact_id>/multispectral-images on HESTIA. Returns
// { artefact_id, images: [{ image_id, view_label, filename, ... }] }; images is
// empty when the artefact has none. Deployments without the endpoint get [].
API.getArtefactMultispectralImages = async (artefactId) => {
    if (!artefactId) {
        return { ok: false, error: "Missing artefact id" };
    }

    if (!API.hasEndpoint("artefact_multispectral_images")) {
        return {
            ok  : true,
            data: { artefact_id: String(artefactId), images: [] }
        };
    }

    return API._request("artefact_multispectral_images", {
        method: "GET",
        path  : `/${encodeURIComponent(artefactId)}/multispectral-images`
    });
};

// URL of HESTIA's GET /multispectral-images/<image_id>/preview, a small WebP for an
// <img>. Returns "" when the deployment has no such endpoint.
API.getMultispectralImagePreviewUrl = (imageId) => {
    if (!imageId || !API.supports("multispectral_image_preview", "GET")) return "";

    const endpoint = API.getEndpoint("multispectral_image_preview");
    return API._buildUrl(`${endpoint}/${encodeURIComponent(imageId)}/preview`);
};

API.getMultispectralImage = async (imageName) => {
    if (API.hasEndpoint("multispectral_image")) {
        return API.get("multispectral_image", {
            image_name: imageName
        });
    }

    return {
        ok  : true,
        data: null
    };
};

API.listSensors = async () => {
    if (API.hasEndpoint("list_sensors")) return API.get("list_sensors");

    return {
        ok  : true,
        data: []
    };
};

API.getSensor = async (sensorId) => {
    if (API.hasEndpoint("sensor")) {
        const response = await API.get("sensor", {
            sensor_id: sensorId,
            per_page : 1
        });
        if (!response.ok || API.config?.deploymentMode !== "hestia") return response;
        return {
            ...response,
            data: Array.isArray(response.data) ? (response.data[0] || null) : response.data
        };
    }

    return {
        ok  : true,
        data: {}
    };
};

API.geodesicLoad = async payload => {
    const response = await API.post("geodesic_load", payload);
    if (!response.ok || response.data?.status !== true) {
        const error = new Error(response.error || "Exact geodesic mesh loading failed");
        error.code = response.code;
        throw error;
    }
    return response.data;
};

API.geodesicHeatLoad = async payload => {
    const response = await API.post("geodesic_heat_load", payload);
    if (!response.ok || response.data?.status !== true) {
        const error = new Error(response.error || "Geodesic mesh loading failed");
        error.code = response.code;
        throw error;
    }
    return response.data;
};

// geodesic exact queries
API.geodesicExact = async payload => {
    const response = await API.post("geodesic_exact", payload);
    if (!response.ok || response.data?.status !== true) {
        const error = new Error(response.error || response.data?.error || "Exact geodesic computation failed");
        error.code = response.code;
        throw error;
    }
    return response.data;
};

//heat method queries
API.geodesicHeat = async payload => {
    const response = await API.post("geodesic_heat", payload);
    if (!response.ok || response.data?.status !== true) {
        const error = new Error(response.error || response.data?.error || "Heat method failed");
        error.code = response.code;
        throw error;
    }
    return response.data;
};

API._request = async (name, options = {}) => {
    const endpointConfig = API.getEndpointConfig(name);
    const endpoint = typeof endpointConfig === "string"
        ? endpointConfig
        : endpointConfig?.endpoint_url;

    if (!endpoint) {
        const error = `Missing endpoint: ${name}`;
        if (options.userTriggered) API._showToast(error);
        return {
            ok: false,
            error
        };
    }

    if (!API.supports(name, options.method || "GET")) {
        return {
            ok: false,
            error: `${options.method || "GET"} is not supported by endpoint: ${name}`
        };
    }

    const requestUrl = API._buildUrl(endpoint + (options.path || ""), options.params);
    return API._requestUrl(requestUrl, {
        ...options,
        timeout_seconds: endpointConfig?.timeout_seconds
    });
};

API._requestUrl = async (requestUrl, options = {}) => {
    let timeoutId;
    try {
        const fetchOptions = {
            method : options.method || "GET",
            headers: API._buildHeaders(options.headers),
            credentials: "include"
        };
        const timeoutSeconds = Number(options.timeout_seconds);

        if (
            Number.isFinite(timeoutSeconds) &&
            timeoutSeconds > 0 &&
            typeof AbortController !== "undefined"
        ) {
            const controller = new AbortController();
            timeoutId = setTimeout(() => controller.abort(), timeoutSeconds * 1000);
            fetchOptions.signal = controller.signal;
        }

        if (options.body instanceof FormData) {
            fetchOptions.body = options.body;
            delete fetchOptions.headers["Content-Type"];
        }
        else if (options.body !== undefined && fetchOptions.method !== "GET") {
            fetchOptions.body = JSON.stringify(options.body);
        }

        const response = await fetch(requestUrl, fetchOptions);
        const contentType = response.headers.get("content-type") || "";
        const data = contentType.includes("application/json")
            ? await API._readJSON(response)
            : await response.text();

        if (timeoutId) clearTimeout(timeoutId);

        if (!response.ok) {
            return {
                ok    : false,
                error : data?.error || data?.message || data || response.statusText,
                code  : data?.code,
                status: response.status
            };
        }

        return {
            ok    : true,
            data  : API._rewriteAssetUrls(data),
            status: response.status
        };
    }
    catch (err) {
        return {
            ok   : false,
            error: err?.message || String(err)
        };
    }
    finally {
        if (timeoutId) clearTimeout(timeoutId);
    }
};

API._readJSON = async (response) => {
    const text = await response.text();
    if (!text) return null;

    return JSON.parse(text);
};

API._buildUrl = (endpoint, params = {}) => {
    const url = new URL(endpoint, API._baseHref());

    for (const key of Object.keys(params || {})) {
        const value = params[key];
        if (value !== undefined && value !== null) {
            url.searchParams.set(key, value);
        }
    }

    return url.toString();
};

API._baseHref = () => API.options?.baseURL || window.location.href;

API._buildHeaders = (headers = {}) => {
    return {
        "Content-Type": "application/json",
        ...headers
    };
};

API._getModelId = (model) => {
    if (typeof model === "object" && model !== null) {
        return model.id || model.artifact_id || model.title || model.name;
    }
    return model;
};

API._reconstructionGlbUrl = (location) => {
    if (typeof location !== "string" || API.config?.deploymentMode !== "hestia") return "";
    try {
        const parsed = new URL(location);
        if (parsed.protocol !== "s3:" || parsed.hostname !== "reconstructions" ||
            !parsed.pathname.toLowerCase().endsWith(".glb")) return "";
        return `/hestia/storage/reconstructions${parsed.pathname}`;
    }
    catch {
        return "";
    }
};

API._normalizeModelEntry = (item = {}, user) => {
    if (typeof item === "string") {
        const username = API._getUsername(user);
        const prefix = username ? `${username}/models/` : "";
        const title = prefix && item.startsWith(prefix) ? item.slice(prefix.length) : item;
        const id = title.split("/").filter(Boolean).pop() || title;
        return { id, title, url: API._proxyAssetUrl(item), gltf_file: item, raw: item };
    }
    const id = item.object_id || item.artifact_id || item.id || item["artefact.ID"] || item.title || item.name || "";
    const title = item.scan_id || item.title || item.Title || item["artefact.Title"] || item.name || item.filename || id;
    const url = API._reconstructionGlbUrl(item.glb_location) || API._proxyAssetUrl(
        item.gltf_file || item.glb_file || item.public_url_glb || item.public_url ||
        item.url || item.path || item.src || ""
    );
    return { id: String(id), title: String(title), url, gltf_file: url, raw: item };
};

API._withDisplayLabels = (entries) => {
    const counts = new Map();
    for (const entry of entries) counts.set(entry.title, (counts.get(entry.title) || 0) + 1);
    const used = new Set();
    return entries.map(entry => {
        let displayLabel = entry.title;
        if (counts.get(entry.title) > 1) {
            displayLabel = `${entry.title} (${entry.id.slice(0, 8)})`;
            if (used.has(displayLabel)) displayLabel = `${entry.title} (${entry.id})`;
        }
        used.add(displayLabel);
        return { ...entry, displayLabel };
    });
};

API._isModelEntry = (entry = {}) => {
    const path = String(entry.url || entry.raw?.filename || "").split(/[?#]/)[0].toLowerCase();
    return [".glb", ".gltf", ".obj"].some(extension => path.endsWith(extension));
};

API._normalizeHestiaArtefact = (data = {}) => {
    const artifact = data.artifact || data;
    const entry = API._normalizeModelEntry(artifact);
    return {
        artefact_data: {
            artefact_data: {
                "artefact.title": entry.title,
                "artefact.glb_file": entry.url,
                "artefact.description": artifact.description || "",
                "artefact.owner": artifact.uploaded_by || artifact.owner || "",
                "artefact.keywords": artifact.keywords || [],
                "artefact.copyright": artifact.copyright || "",
                artifact_id: entry.id
            },
            annotations: {
                "artefact.annotations": data.annotations || {}
            },
            sensorial_data: {
                sensors: data.sensor_readings || []
            },
            artefact_metadata: {
                "artefact.metadata": artifact.metadata || {}
            }
        }
    };
};

API._proxyAssetUrl = (value, allowApiRoute = false) => {
    if (typeof value !== "string" || API.config?.deploymentMode !== "hestia") return value;
    if (value.startsWith("/hestia/")) return value;
    try {
        const publicBase = new URL(API.config.hestiaApiPublicUrl, window.location.href);
        const asset = new URL(value, publicBase);
        if (
            asset.origin !== publicBase.origin &&
            !(allowApiRoute && asset.pathname === "/multispectral/file")
        ) return value;
        return `/hestia${asset.pathname}${asset.search}${asset.hash}`;
    }
    catch {
        return value;
    }
};

API._rewriteAssetUrls = (value, key = "") => {
    if (Array.isArray(value)) return value.map(item => API._rewriteAssetUrls(item, key));
    if (value && typeof value === "object") {
        const result = {};
        for (const childKey of Object.keys(value)) {
            const childPath = key ? `${key}.${childKey}` : childKey;
            result[childKey] = API._rewriteAssetUrls(value[childKey], childPath);
        }
        return result;
    }
    if (typeof value !== "string") return value;
    const normalizedKey = key.toLowerCase();
    if (normalizedKey.includes("url") || normalizedKey.includes("file") || normalizedKey === "src") {
        return API._proxyAssetUrl(value, normalizedKey.includes("api_urls"));
    }
    return value;
};

API._getUsername = (user) => {
    return user?.username || user?.id || user?.name || globalThis.THOTH?.user?.username;
};

API._showToast = (message) => {
    if (API.options?.notify) API.options.notify(message);
    else if (globalThis.THOTH?.FE?.showToast) globalThis.THOTH.FE.showToast(message);
};

API._encodePath = (value) => String(value || "")
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");

export default API;
