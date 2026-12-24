import { randomUUID } from "crypto";
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { resolveSecret } from "./secretVault";

const globalForS3 = globalThis as unknown as {
  __tradeposS3Client?: S3Client;
};

function getS3Config() {
  const bucket = process.env.S3_BUCKET?.trim();
  const endpoint = process.env.S3_ENDPOINT?.trim();
  const region = process.env.S3_REGION?.trim() || "auto";
  const accessKeyId = resolveSecret("S3_ACCESS_KEY_ID");
  const secretAccessKey = resolveSecret("S3_SECRET_ACCESS_KEY");

  if (!bucket || !endpoint || !accessKeyId || !secretAccessKey) {
    return null;
  }

  return { bucket, endpoint, region, accessKeyId, secretAccessKey };
}

export function isS3Configured(): boolean {
  return getS3Config() !== null;
}

function getS3Client(): { client: S3Client; bucket: string } | null {
  const cfg = getS3Config();
  if (!cfg) return null;
  if (!globalForS3.__tradeposS3Client) {
    globalForS3.__tradeposS3Client = new S3Client({
      region: cfg.region,
      endpoint: cfg.endpoint,
      forcePathStyle: true,
      credentials: {
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
      },
    });
  }
  return { client: globalForS3.__tradeposS3Client, bucket: cfg.bucket };
}

export function detectImageExtension(buffer: Buffer): { ext: string; mime: string } | null {
  if (buffer.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return { ext: "png", mime: "image/png" };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: "jpg", mime: "image/jpeg" };
  }

  // WEBP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { ext: "webp", mime: "image/webp" };
  }

  return null;
}

export async function uploadTenantImageToBucket(params: {
  tenantId: string;
  folder: "avatars" | "products" | "logos";
  buffer: Buffer;
}): Promise<{ key: string; url: string }> {
  const s3 = getS3Client();
  if (!s3) {
    throw new Error("Object storage is not configured.");
  }
  const detected = detectImageExtension(params.buffer);
  if (!detected) {
    throw new Error("Unsupported image format. Only PNG, JPG, and WEBP are allowed.");
  }
  if (params.buffer.length > 2 * 1024 * 1024) {
    throw new Error("Image exceeds maximum 2MB size limit.");
  }

  const safeTenant = params.tenantId.replace(/[^a-zA-Z0-9_-]/g, "");
  const objectKey = `tenants/${safeTenant}/${params.folder}/${randomUUID()}.${detected.ext}`;

  await s3.client.send(
    new PutObjectCommand({
      Bucket: s3.bucket,
      Key: objectKey,
      Body: params.buffer,
      ContentType: detected.mime,
      CacheControl: "private, max-age=31536000",
    })
  );

  return {
    key: objectKey,
    url: `/api/media/${objectKey}`,
  };
}

export async function fetchTenantObjectFromBucket(objectKey: string): Promise<{
  body: Uint8Array;
  contentType: string;
} | null> {
  const s3 = getS3Client();
  if (!s3) return null;

  try {
    const res = await s3.client.send(
      new GetObjectCommand({
        Bucket: s3.bucket,
        Key: objectKey,
      })
    );
    if (!res.Body) return null;
    const bytes = await res.Body.transformToByteArray();
    return {
      body: bytes,
      contentType: res.ContentType || "application/octet-stream",
    };
  } catch {
    return null;
  }
}
