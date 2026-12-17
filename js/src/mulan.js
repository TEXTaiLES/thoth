/*===========================================================================

    THOTH
    MulAn (multispectral annotator) link

    An artefact whose HESTIA record links one or more multispectral images
    (e.g. a top and a bottom view) gets an "Open in MulAn" button. It opens a
    dialog of preview cards, Mulan.PAGE_SIZE per page; a card opens its image
    in MulAn's viewer.

===========================================================================*/
let Mulan = {};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Mulan.PAGE_SIZE = 4;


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
// as [{ imageId, label, width, height, channelCount }] in HESTIA's order. Entries without
// a UUID and duplicates are dropped. The label is the view label, else the filename, else
// "Image <n>". A size or channel count that is not a positive integer becomes null.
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
        images.push({
            imageId,
            label,
            width       : positiveInteger(image.width),
            height      : positiveInteger(image.height),
            channelCount: positiveInteger(image.channel_count)
        });
    }
    return images;
};

const positiveInteger = (value) => {
    const number = Number(value);
    return Number.isInteger(number) && number > 0 ? number : null;
};

// Returns the card's secondary line, e.g. "2048 × 1536 · 5 bands", leaving out unknown parts.
Mulan.formatDetails = ({ width, height, channelCount } = {}) => {
    const parts = [];
    if (width && height) parts.push(`${width} × ${height}`);
    if (channelCount) parts.push(`${channelCount} ${channelCount === 1 ? "band" : "bands"}`);
    return parts.join(" · ");
};

// Returns one page of items. page is clamped to the existing pages (0-based); an empty list has one empty page.
Mulan.getPage = (items = [], page = 0, pageSize = Mulan.PAGE_SIZE) => {
    const total = items.length;
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    const current = Math.min(Math.max(0, Math.trunc(Number(page)) || 0), pageCount - 1);
    const start = current * pageSize;
    const pageItems = items.slice(start, start + pageSize);

    return {
        items    : pageItems,
        page     : current,
        pageCount,
        total,
        first    : total ? start + 1 : 0,
        last     : start + pageItems.length
    };
};

// Returns the MulAn viewer URL for one image, or "" when either part is unusable.
Mulan.buildViewerUrl = (baseUrl, imageId) => {
    if (!baseUrl || !UUID_PATTERN.test(String(imageId || ""))) return "";

    const url = new URL("viewer", baseUrl);
    url.searchParams.set("image_id", String(imageId).toLowerCase());
    return url.href;
};

// Resolves to [{ label, details, url, previewUrl }], one per image linked to the artefact
// THOTH was opened with. previewUrl is "" when the deployment serves no previews. The
// list is empty when the button should stay hidden (no MulAn URL, no artefact, no
// linked image, or an error).
Mulan.resolveArtefactViewerLinks = async ({ config, artefactId, api }) => {
    const baseUrl = Mulan.getBaseUrl(config);
    if (!baseUrl || !artefactId || !api?.getArtefactMultispectralImages) return [];

    const response = await api.getArtefactMultispectralImages(artefactId);
    return Mulan.getImages(response).map(image => ({
        label     : image.label,
        details   : Mulan.formatDetails(image),
        url       : Mulan.buildViewerUrl(baseUrl, image.imageId),
        previewUrl: api.getMultispectralImagePreviewUrl?.(image.imageId) || ""
    }));
};


export default Mulan;
