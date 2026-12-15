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

    assert.deepEqual(images, [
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
    ])), [{ imageId: IMAGE_ID, label: "top" }]);

    assert.deepEqual(Mulan.getImages(ok([])), []);
    assert.deepEqual(Mulan.getImages({ ok: true, data: { images: null } }), []);
    assert.deepEqual(Mulan.getImages({ ok: false, error: "502", data: { images: [{ image_id: IMAGE_ID }] } }), []);
    assert.deepEqual(Mulan.getImages(undefined), []);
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
                { image_id: IMAGE_ID, view_label: "bottom" },
                { image_id: OTHER_ID, view_label: "top" }
            ]);
        }
    };
    const links = await Mulan.resolveArtefactViewerLinks({
        config: { mulanUrl: "http://localhost:5001" }, artefactId: "1", api
    });

    assert.equal(requestedId, "1");
    assert.deepEqual(links, [
        { label: "bottom", url: `http://localhost:5001/viewer?image_id=${IMAGE_ID}` },
        { label: "top", url: `http://localhost:5001/viewer?image_id=${OTHER_ID}` }
    ]);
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
