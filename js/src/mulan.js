/*===========================================================================

    THOTH
    MulAn (multispectral annotator) link

    An artefact whose HESTIA record links one or more multispectral images
    (e.g. a top and a bottom view) gets an "Open in MulAn" button that opens
    those images in MulAn's viewer.

===========================================================================*/
let Mulan = {};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


// Returns MulAn's base URL (with a trailing slash), or "" when it is missing or not http(s).
Mulan.getBaseUrl = (config = {}) => {
    const value = String(config?.mulanUrl || "").trim();
    if (!value) return "";

    try {
        const url = new URL(value);
        if (url.protocol !== "http:" && url.protocol !== "https:") return "";
        if (!url.pathname.endsWith("/")) url.pathname += "/";
        url.search = "";
        url.hash = "";
        return url.href;
    }
    catch {
        return "";
    }
};

// Returns the usable images from a GET /artefacts/<id>/multispectral-images response,
// as [{ imageId, label }] in HESTIA's order. Entries without a UUID and duplicates are
// dropped. The label is the view label, else the filename, else "Image <n>".
Mulan.getImages = (response) => {
    if (!response?.ok || !Array.isArray(response.data?.images)) return [];

    const seen = new Set();
    const images = [];
    for (const image of response.data.images) {
        const imageId = String(image?.image_id || "").trim().toLowerCase();
        if (!UUID_PATTERN.test(imageId) || seen.has(imageId)) continue;
        seen.add(imageId);

        const label = String(image.view_label || "").trim()
            || String(image.filename || "").trim()
            || `Image ${images.length + 1}`;
        images.push({ imageId, label });
    }
    return images;
};

// Returns the MulAn viewer URL for one image, or "" when either part is unusable.
Mulan.buildViewerUrl = (baseUrl, imageId) => {
    if (!baseUrl || !UUID_PATTERN.test(String(imageId || ""))) return "";

    const url = new URL("viewer", baseUrl);
    url.searchParams.set("image_id", String(imageId).toLowerCase());
    return url.href;
};

// Resolves to [{ label, url }], one per image linked to the artefact THOTH was opened
// with. It is empty when the button should stay hidden (no MulAn URL, no artefact,
// no linked image, or an error).
Mulan.resolveArtefactViewerLinks = async ({ config, artefactId, api }) => {
    const baseUrl = Mulan.getBaseUrl(config);
    if (!baseUrl || !artefactId || !api?.getArtefactMultispectralImages) return [];

    const response = await api.getArtefactMultispectralImages(artefactId);
    return Mulan.getImages(response).map(({ imageId, label }) => ({
        label,
        url: Mulan.buildViewerUrl(baseUrl, imageId)
    }));
};


export default Mulan;
