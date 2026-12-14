"use strict";

const {HttpsError} = require("firebase-functions/v1/https");
const {createHash} = require("node:crypto");

const managementPath = "management/CWGXCLYchpm95b3KjoDJ";
// This subcollection is read-only for app users. Self-registered accounts
// also have mode=production, so mode alone cannot authorize transfers.
const transferSettingsPath = managementPath + "/permissions/clientTransfers";

function validId(value) {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}

function normalize(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function transferId(globalId) {
  return "transfer_" + createHash("sha256").update(globalId).digest("hex");
}

function pendingCopy(source, sourceUserId, sourceClientId, uid) {
  if (source.transferStatus === "pending" || source._firestoreV2Archive) {
    throw new HttpsError("failed-precondition",
        "Impossible de transférer un dossier en attente ou archivé.");
  }
  const {agent, employee, locationName, ...client} = source;
  return {
    ...client,
    uid,
    globalClientId: client.globalClientId || sourceClientId,
    transferStatus: "pending",
    transferSourceUserId: sourceUserId,
    transferSourceClientId: sourceClientId,
  };
}

async function sendClientTransfer(db, auth, data) {
  if (!auth || !auth.uid) {
    throw new HttpsError("unauthenticated", "Connexion requise.");
  }
  const {sourceClientId, targetUserId, adminWord} = data || {};
  const sourceUserId = auth.uid;
  if (auth.token.portalClient || !auth.token.email_verified ||
      sourceUserId !== data?.sourceUserId || !normalize(adminWord)) {
    throw new HttpsError("permission-denied", "Accès administrateur requis.");
  }
  if (!validId(sourceClientId) || !validId(targetUserId) ||
      targetUserId === sourceUserId) {
    throw new HttpsError("invalid-argument", "Client ou destination invalide.");
  }

  const source = db.doc(`users/${sourceUserId}`);
  const target = db.doc(`users/${targetUserId}`);
  const clients = target.collection("clients");
  return db.runTransaction(async (tx) => {
    const [settings, management, from, to] = await tx.getAll(
        db.doc(transferSettingsPath), db.doc(managementPath), source, target);
    const destinations = settings.get("destinations")?.[sourceUserId];
    const expected = normalize(management.get("rolePasswords.admin"));
    if (!Array.isArray(destinations) || !destinations.includes(targetUserId) || !expected ||
        normalize(adminWord) !== expected ||
        from.get("mode") !== "production" || to.get("mode") !== "production") {
      throw new HttpsError("permission-denied",
          "Vérifiez le mot administrateur et les localisations autorisées.");
    }
    const client = await tx.get(source.collection("clients").doc(sourceClientId));
    if (!client.exists) {
      throw new HttpsError("not-found", "Client introuvable.");
    }
    const globalId = client.get("globalClientId") || sourceClientId;
    if (!validId(globalId)) {
      throw new HttpsError("failed-precondition", "Identifiant client invalide.");
    }
    // A stable destination ID also prevents two simultaneous retries creating
    // two proposals. Check legacy random-ID transfers and returning clients.
    const uid = transferId(globalId);
    const copy = pendingCopy(client.data(), sourceUserId, sourceClientId, uid);
    const matches = await tx.get(clients.where("globalClientId", "==", globalId).limit(1));
    const [original, existing] = await tx.getAll(clients.doc(globalId), clients.doc(uid));
    const prior = matches.docs[0] || (existing.exists ? existing : original);
    if (prior.exists) {
      if (prior.get("transferStatus") === "pending" &&
          prior.get("transferSourceUserId") === sourceUserId &&
          prior.get("transferSourceClientId") === sourceClientId) {
        return {uid: prior.id, created: false};
      }
      throw new HttpsError("already-exists", "Ce client existe déjà à destination.");
    }
    tx.create(clients.doc(uid), copy);
    return {uid, created: true};
  });
}

module.exports = {sendClientTransfer, pendingCopy, transferId, transferSettingsPath};
