/*===========================================================================

    THOTH
    MulAn (multispectral annotator) link

    An artefact whose HESTIA record has a multispectral_image_id gets an
    "Open in MulAn" button that opens that image in MulAn's viewer.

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

// Returns the image id from a GET /artefacts/<id>/multispectral-image response, or "".
Mulan.getImageId = (response) => {
    if (!response?.ok) return "";

    const imageId = String(response.data?.multispectral_image_id || "").trim();
    return UUID_PATTERN.test(imageId) ? imageId.toLowerCase() : "";
};

// Returns the MulAn viewer URL for one image, or "" when either part is unusable.
Mulan.buildViewerUrl = (baseUrl, imageId) => {
    if (!baseUrl || !UUID_PATTERN.test(String(imageId || ""))) return "";

    const url = new URL("viewer", baseUrl);
    url.searchParams.set("image_id", String(imageId).toLowerCase());
    return url.href;
};

// Resolves to the viewer URL for the artefact THOTH was opened with, or "" when
// the button should stay hidden (no MulAn URL, no artefact, no linked image, or an error).
Mulan.resolveArtefactViewerUrl = async ({ config, artefactId, api }) => {
    const baseUrl = Mulan.getBaseUrl(config);
    if (!baseUrl || !artefactId || !api?.getArtefactMultispectralImage) return "";

    const response = await api.getArtefactMultispectralImage(artefactId);
    return Mulan.buildViewerUrl(baseUrl, Mulan.getImageId(response));
};


export default Mulan;
