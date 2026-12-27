import mongoose from 'mongoose';

export const schemaOptions = { versionKey: false, minimize: false } as const;

export const newId = (): string => new mongoose.Types.ObjectId().toHexString();

export async function connectDb(url: string): Promise<void> {
  await mongoose.connect(url, { serverSelectionTimeoutMS: 10_000 });
  // Builds the indexes of every model that has been imported.
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
}

export const disconnectDb = (): Promise<void> => mongoose.disconnect();

export const isDuplicateKey = (error: unknown): boolean =>
  error instanceof mongoose.mongo.MongoServerError && error.code === 11_000;
