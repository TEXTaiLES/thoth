import assert from "node:assert/strict";
import test from "node:test";
import Mulan from "../src/mulan.js";

const IMAGE_ID = "4376718f-2df0-5ac2-b574-fc5c2bca03a9";
const OTHER_ID = "212a35f9-5536-46a5-855f-ab4e94e87b96";
const THIRD_ID = "1ba21537-dd4e-4943-b396-38762a37da5a";

const ok = images => ({ ok: true, data: { artefact_id: "1", images } });

test("base URL gets a trailing slash and drops query and hash", () => {
    assert.equal(Mulan.getBaseUrl({ mulanUrl: "http://localhost:5001" }), "http://localhost:5001/");
    assert.equal(Mulan.getBaseUrl({ mulanUrl: " https://example.org/mulan?x=1#y " }), "https://example.org/mulan/");
});

test("missing, invalid or non-http MulAn URLs disable the button", () => {
    for (const mulanUrl of [undefined, "", "   ", "not a url", "javascript:alert(1)", "ftp://example.org/"]) {
        assert.equal(Mulan.getBaseUrl({ mulanUrl }), "", String(mulanUrl));
    }
    assert.equal(Mulan.getBaseUrl(undefined), "");
});

test("images keep HESTIA's order and are labelled by view label, filename, then position", () => {
    const images = Mulan.getImages(ok([
        { image_id: IMAGE_ID.toUpperCase(), view_label: " top ", filename: "a.tif" },
        { image_id: OTHER_ID, view_label: null, filename: "dragon.tif" },
        { image_id: THIRD_ID, view_label: "", filename: "" }
    ]));

    assert.deepEqual(images.map(({ imageId, label }) => ({ imageId, label })), [
        { imageId: IMAGE_ID, label: "top" },
        { imageId: OTHER_ID, label: "dragon.tif" },
        { imageId: THIRD_ID, label: "Image 3" }
    ]);
});

test("entries without a UUID, duplicates and failed responses yield no images", () => {
    assert.deepEqual(Mulan.getImages(ok([
        { image_id: "../../etc", view_label: "bad" },
        null,
        { image_id: IMAGE_ID, view_label: "top" },
        { image_id: IMAGE_ID, view_label: "again" }
    ])), [{ imageId: IMAGE_ID, label: "top", width: null, height: null, channelCount: null }]);

    assert.deepEqual(Mulan.getImages(ok([])), []);
    assert.deepEqual(Mulan.getImages({ ok: true, data: { images: null } }), []);
    assert.deepEqual(Mulan.getImages({ ok: false, error: "502", data: { images: [{ image_id: IMAGE_ID }] } }), []);
    assert.deepEqual(Mulan.getImages(undefined), []);
});

test("image size and channel count are kept only when they are positive integers", () => {
    const [image, odd] = Mulan.getImages(ok([
        { image_id: IMAGE_ID, width: 2048, height: 1536, channel_count: 5 },
        { image_id: OTHER_ID, width: "12.5", height: -3, channel_count: "7" }
    ]));

    assert.deepEqual(image, { imageId: IMAGE_ID, label: "Image 1", width: 2048, height: 1536, channelCount: 5 });
    assert.deepEqual(odd, { imageId: OTHER_ID, label: "Image 2", width: null, height: null, channelCount: 7 });
});

test("card details show size and band count, leaving out unknown parts", () => {
    assert.equal(Mulan.formatDetails({ width: 2048, height: 1536, channelCount: 5 }), "2048 × 1536 · 5 bands");
    assert.equal(Mulan.formatDetails({ width: 10, height: 20, channelCount: 1 }), "10 × 20 · 1 band");
    assert.equal(Mulan.formatDetails({ width: 10, height: null, channelCount: 3 }), "3 bands");
    assert.equal(Mulan.formatDetails({ width: 10, height: 20, channelCount: null }), "10 × 20");
    assert.equal(Mulan.formatDetails({}), "");
    assert.equal(Mulan.formatDetails(), "");
});

test("pages hold four cards and report their range", () => {
    const items = Array.from({ length: 10 }, (_, i) => i + 1);

    assert.deepEqual(Mulan.getPage(items, 0), { items: [1, 2, 3, 4], page: 0, pageCount: 3, total: 10, first: 1, last: 4 });
    assert.deepEqual(Mulan.getPage(items, 2), { items: [9, 10], page: 2, pageCount: 3, total: 10, first: 9, last: 10 });
    assert.deepEqual(Mulan.getPage([1, 2, 3, 4], 0).pageCount, 1);
    assert.deepEqual(Mulan.getPage([1, 2, 3, 4, 5], 1).items, [5]);
});

test("out-of-range pages are clamped and an empty list has one empty page", () => {
    const items = [1, 2, 3, 4, 5];

    assert.equal(Mulan.getPage(items, -1).page, 0);
    assert.equal(Mulan.getPage(items, 9).page, 1);
    assert.equal(Mulan.getPage(items, "x").page, 0);
    assert.deepEqual(Mulan.getPage([], 0), { items: [], page: 0, pageCount: 1, total: 0, first: 0, last: 0 });
});

test("viewer URL keeps the MulAn path prefix and encodes the image id", () => {
    assert.equal(
        Mulan.buildViewerUrl("http://localhost:5001/", IMAGE_ID),
        `http://localhost:5001/viewer?image_id=${IMAGE_ID}`
    );
    assert.equal(
        Mulan.buildViewerUrl("https://example.org/mulan/", IMAGE_ID),
        `https://example.org/mulan/viewer?image_id=${IMAGE_ID}`
    );
    assert.equal(Mulan.buildViewerUrl("", IMAGE_ID), "");
    assert.equal(Mulan.buildViewerUrl("http://localhost:5001/", "x"), "");
});

test("artefact lookup resolves to one viewer link per image", async () => {
    let requestedId;
    const api = {
        getArtefactMultispectralImages: async id => {
            requestedId = id;
            return ok([
                { image_id: IMAGE_ID, view_label: "bottom", width: 640, height: 480, channel_count: 5 },
                { image_id: OTHER_ID, view_label: "top" }
            ]);
        },
        getMultispectralImagePreviewUrl: id => `http://thoth/hestia/multispectral-images/${id}/preview`
    };
    const links = await Mulan.resolveArtefactViewerLinks({
        config: { mulanUrl: "http://localhost:5001" }, artefactId: "1", api
    });

    assert.equal(requestedId, "1");
    assert.deepEqual(links, [
        {
            label     : "bottom",
            details   : "640 × 480 · 5 bands",
            url       : `http://localhost:5001/viewer?image_id=${IMAGE_ID}`,
            previewUrl: `http://thoth/hestia/multispectral-images/${IMAGE_ID}/preview`
        },
        {
            label     : "top",
            details   : "",
            url       : `http://localhost:5001/viewer?image_id=${OTHER_ID}`,
            previewUrl: `http://thoth/hestia/multispectral-images/${OTHER_ID}/preview`
        }
    ]);
});

test("links get no preview URL when the API cannot serve previews", async () => {
    const api = { getArtefactMultispectralImages: async () => ok([{ image_id: IMAGE_ID }]) };
    const [link] = await Mulan.resolveArtefactViewerLinks({
        config: { mulanUrl: "http://localhost:5001" }, artefactId: "1", api
    });

    assert.equal(link.previewUrl, "");
    assert.equal(link.url, `http://localhost:5001/viewer?image_id=${IMAGE_ID}`);
});

test("artefact lookup is skipped without a MulAn URL or an artefact id", async () => {
    let calls = 0;
    const api = { getArtefactMultispectralImages: async () => { calls++; return ok([]); } };

    assert.deepEqual(await Mulan.resolveArtefactViewerLinks({ config: {}, artefactId: "1", api }), []);
    assert.deepEqual(await Mulan.resolveArtefactViewerLinks({ config: { mulanUrl: "http://localhost:5001" }, artefactId: null, api }), []);
    assert.equal(calls, 0);
});

test("artefact without a linked image hides the button", async () => {
    const api = { getArtefactMultispectralImages: async () => ok([]) };
    const links = await Mulan.resolveArtefactViewerLinks({
        config: { mulanUrl: "http://localhost:5001" }, artefactId: "2", api
    });

    assert.deepEqual(links, []);
});
