#!/usr/bin/env node
import { chmod, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID;
const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY || process.env.FIREBASE_API_KEY;
const outputPath = resolve(process.argv[2] || '/tmp/firestore-content-export.json');
const collections = ['settings', 'categories', 'lectures', 'announcements'];

if (!projectId || !apiKey) {
  console.error('Set NEXT_PUBLIC_FIREBASE_PROJECT_ID and NEXT_PUBLIC_FIREBASE_API_KEY (or FIREBASE_PROJECT_ID/FIREBASE_API_KEY) in the environment.');
  process.exit(2);
}

function convertValue(value) {
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return value.doubleValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('nullValue' in value) return null;
  if ('timestampValue' in value) return value.timestampValue;
  if ('referenceValue' in value) return value.referenceValue;
  if ('bytesValue' in value) return value.bytesValue;
  if ('geoPointValue' in value) return value.geoPointValue;
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(convertValue);
  if ('mapValue' in value) return convertFields(value.mapValue.fields || {});
  return null;
}

function convertFields(fields) {
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, convertValue(value)]));
}

async function readCollection(collection) {
  const documents = [];
  let pageToken = '';
  do {
    const endpoint = new URL(`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${collection}`);
    endpoint.searchParams.set('key', apiKey);
    endpoint.searchParams.set('pageSize', '1000');
    if (pageToken) endpoint.searchParams.set('pageToken', pageToken);
    const response = await fetch(endpoint);
    if (!response.ok) throw new Error(`Firestore read failed for ${collection} (HTTP ${response.status}).`);
    const result = await response.json();
    for (const document of result.documents || []) {
      const id = document.name.split('/').pop();
      documents.push({ id, ...convertFields(document.fields || {}) });
    }
    pageToken = result.nextPageToken || '';
  } while (pageToken);
  return documents;
}

const data = { collections: {} };
for (const collection of collections) {
  data.collections[collection] = await readCollection(collection);
}

await writeFile(outputPath, JSON.stringify(data), { mode: 0o600 });
await chmod(outputPath, 0o600);
console.log(`Exported content only: ${collections.map((name) => `${name}=${data.collections[name].length}`).join(', ')}`);
console.log(`Saved to ${outputPath}; this file contains no admin documents or passwords.`);
