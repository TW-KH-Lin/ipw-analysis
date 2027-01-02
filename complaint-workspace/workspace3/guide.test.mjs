import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = path => readFileSync(new URL(path, import.meta.url));
const topics = JSON.parse(read("./guide/topics.json"));
test("Guide follows the manual pages and has complete steps in each language", () => {
  assert.equal(topics.length, 38);
  topics.forEach((topic, index) => {
    assert.equal(topic.page, index + 3);
    assert.ok(topic.tool && topic.images.length);
    for (const language of ["zh-Hant", "en", "de"]) {
      const {title, lead, steps, note} = topic[language];
      assert.equal(steps.length, 3);
      assert.ok([title, lead, ...steps, note].every(s => s.trim().length));
    }
  });
});
test("Each topic image, language PDF and practice archive is packaged", () => {
  for (const topic of topics) {
    for (const key of topic.images) {
      assert.match(key, /^[a-z0-9-]+$/);
      assert.equal(read("./guide/images/"+key+".png").subarray(1,4).toString(), "PNG");
    }
  }
  for (const language of ["ZH-TW", "en", "de"]) {
    const file = "./guide/IPW-v184.4-"+language.toUpperCase()+".pdf";
    assert.equal(read(file).subarray(0,5).toString(), "%PDF-");
  }
  assert.equal(read("./guide/IPW-practice.zip").subarray(0,2).toString(), "PK");
});
