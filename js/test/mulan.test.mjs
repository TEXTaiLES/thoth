import assert from "node:assert/strict";
import test from "node:test";
import Mulan from "../src/mulan.js";

const IMAGE_ID = "4376718f-2df0-5ac2-b574-fc5c2bca03a9";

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

test("image id is read only from a successful response holding a UUID", () => {
    assert.equal(Mulan.getImageId({ ok: true, data: { multispectral_image_id: IMAGE_ID.toUpperCase() } }), IMAGE_ID);
    assert.equal(Mulan.getImageId({ ok: true, data: { multispectral_image_id: null } }), "");
    assert.equal(Mulan.getImageId({ ok: true, data: { multispectral_image_id: "../../etc" } }), "");
    assert.equal(Mulan.getImageId({ ok: false, error: "502", data: { multispectral_image_id: IMAGE_ID } }), "");
    assert.equal(Mulan.getImageId(undefined), "");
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

test("artefact lookup resolves to the viewer URL when everything is present", async () => {
    let requestedId;
    const api = {
        getArtefactMultispectralImage: async id => {
            requestedId = id;
            return { ok: true, data: { artefact_id: id, multispectral_image_id: IMAGE_ID } };
        }
    };
    const url = await Mulan.resolveArtefactViewerUrl({
        config: { mulanUrl: "http://localhost:5001" }, artefactId: "1", api
    });

    assert.equal(requestedId, "1");
    assert.equal(url, `http://localhost:5001/viewer?image_id=${IMAGE_ID}`);
});

test("artefact lookup is skipped without a MulAn URL or an artefact id", async () => {
    let calls = 0;
    const api = { getArtefactMultispectralImage: async () => { calls++; return { ok: true, data: {} }; } };

    assert.equal(await Mulan.resolveArtefactViewerUrl({ config: {}, artefactId: "1", api }), "");
    assert.equal(await Mulan.resolveArtefactViewerUrl({ config: { mulanUrl: "http://localhost:5001" }, artefactId: null, api }), "");
    assert.equal(calls, 0);
});

test("artefact without a linked image hides the button", async () => {
    const api = { getArtefactMultispectralImage: async () => ({ ok: true, data: { multispectral_image_id: null } }) };
    const url = await Mulan.resolveArtefactViewerUrl({
        config: { mulanUrl: "http://localhost:5001" }, artefactId: "2", api
    });

    assert.equal(url, "");
});
