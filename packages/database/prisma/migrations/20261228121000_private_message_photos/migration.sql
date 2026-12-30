CREATE TABLE "MessagePhoto" (
  "messageId" TEXT PRIMARY KEY REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "objectKey" TEXT NOT NULL UNIQUE,
  "sizeBytes" INTEGER NOT NULL CHECK ("sizeBytes" > 0),
  "digest" TEXT NOT NULL
);
