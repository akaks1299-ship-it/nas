import { presignS3Url } from './worker.js';

const env = {
  R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID,
  R2_BUCKET_NAME: process.env.R2_BUCKET_NAME,
  R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
  R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
};

const key = 'selftest/hello.txt';
const put = await presignS3Url(env, { method: 'PUT', key, expiresIn: 600 });
const get = await presignS3Url(env, { method: 'GET', key, expiresIn: 600 });
const del = await presignS3Url(env, { method: 'DELETE', key, expiresIn: 600 });

const putRes = await fetch(put, { method: 'PUT', body: 'teamvault r2 selftest', headers: { 'Content-Type': 'text/plain' } });
console.log('PUT', putRes.status, putRes.headers.get('etag') || '');
const getRes = await fetch(get);
console.log('GET', getRes.status, (await getRes.text()).slice(0, 60));
const headRes = await fetch(put, { method: 'HEAD' });
console.log('HEAD', headRes.status);
const delRes = await fetch(del, { method: 'DELETE' });
console.log('DELETE', delRes.status);
