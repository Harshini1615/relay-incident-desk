import { MongoClient } from 'mongodb';
import { samples } from './samples.js';

export async function openStore(uri, seed = true) {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    const collection = client.db().collection('incidents');
    await collection.createIndex({ id: 1 }, { unique: true });
    await collection.createIndex({ updatedAt: -1 });
    if (seed) {
      for (const incident of samples()) {
        await collection.updateOne({ id: incident.id }, { $setOnInsert: incident }, { upsert: true });
      }
    }
    const projection = { _id: 0 };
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
