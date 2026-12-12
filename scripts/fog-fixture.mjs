import assert from "node:assert/strict";

export function fogFixture() {
  const records = new Map();
  const paints = [];
  const Fog = {
    collection: new Map(),
    async load({scene,user}) { return records.get(scene.id+"/"+user.id) ?? null; },
    async createDocuments(rows) {
      for (const row of rows) {
        const id = row.scene+"/"+row.user;
        assert.equal(records.has(id),false);
        records.set(id,{...row,id});
      }
      return rows;
    },
    async updateDocuments(rows) {
      for (const row of rows) {
        assert.ok(this.collection.has(row._id), "v13 requires a cached document to update");
        Object.assign(records.get(row._id),row);
      }
      return rows;
    },
  };
  const canvas = () => ({
    getContext() {return {fillRect(...args){assert.equal(this.fillStyle,"white");paints.push(args);}};},
    toDataURL() {return "data:image/png;base64,fixture";},
  });
  game.collections = new Map([["FogExploration",Fog.collection]]);
  return {Fog, records, paints, canvas};
}
