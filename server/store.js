import { MongoClient } from 'mongodb';
import { samples } from './samples.js';

export async function openStore(uri, seed = true) {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    const collection = client.db().collection('incidents');
    await collection.createIndex({ id: 1 }, { unique: true });
    await collection.createIndex({ updatedAt: -1 });
    await collection.createIndex(
      { creationKey: 1 },
      {
        name: 'unique_incident_creation_key',
        unique: true,
        partialFilterExpression: { creationKey: { $type: 'string' } },
      },
    );
    if (seed) {
      for (const incident of samples()) {
        await collection.updateOne({ id: incident.id }, { $setOnInsert: incident }, { upsert: true });
      }
    }
    const projection = { _id: 0, creationKey: 0, creationFingerprint: 0 };
    return {
      close: () => client.close(),
      list: () =>
        collection
          .find({}, { projection: { ...projection, events: 0 } })
          .sort({ updatedAt: -1 })
          .toArray(),
      get: (id) => collection.findOne({ id }, { projection }),
      async insert(incident) {
        await collection.insertOne({ ...incident });
        return incident;
      },
      async insertWithKey(incident, creationKey, creationFingerprint) {
        try {
          await collection.insertOne({ ...incident, creationKey, creationFingerprint });
          return { incident, created: true };
        } catch (error) {
          if (error.code !== 11000 || error.keyPattern?.creationKey !== 1) throw error;
          const saved = await collection.findOne(
            { creationKey },
            { projection: { _id: 0, creationKey: 0 }, readPreference: 'primary' },
          );
          if (!saved) throw error;
          const { creationFingerprint: original, ...existing } = saved;
          return original === creationFingerprint ? { incident: existing, created: false } : null;
        }
      },
      // Compare and append in one MongoDB write. Two responders cannot silently overwrite one another.
      append: (id, version, event) =>
        collection.findOneAndUpdate(
          { id, version },
          {
            $set: {
              owner: event.owner,
              phase: event.phase,
              failures: event.failures,
              updatedAt: event.time,
            },
            $push: { events: event },
            $inc: { version: 1 },
          },
          { returnDocument: 'after', projection },
        ),
    };
  } catch (error) {
    await client.close();
    throw error;
  }
}
