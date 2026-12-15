// Merkliste über Firebase Firestore: auslese/{code}/feedback/{itemId}
// Der Code kommt einmalig über den persönlichen Link (?code=...) und bleibt auf dem Gerät gespeichert.

const SDK = "https://www.gstatic.com/firebasejs/10.14.1";

export async function connect({ code, config, onData, onError }) {
  if (!config || !config.projectId) throw Object.assign(new Error("Firebase fehlt"), { code: "no-config" });
  let appMod, fs;
  try {
    appMod = await import(`${SDK}/firebase-app.js`);
    fs = await import(`${SDK}/firebase-firestore.js`);
  } catch (e) {
    throw Object.assign(new Error("Firebase-Bibliothek nicht ladbar"), { code: "sdk-blocked" });
  }
  const app = appMod.initializeApp(config, "auslese");
  const db = fs.getFirestore(app);
  const col = fs.collection(db, "auslese", code, "feedback");
  fs.onSnapshot(col, (snap) => {
    const f = {};
    snap.forEach((d) => { f[d.id] = d.data(); });
    onData(f);
  }, (err) => onError && onError(err));
  return {
    set: (id, data) => fs.setDoc(fs.doc(col, id), data),
    remove: (id) => fs.deleteDoc(fs.doc(col, id)),
  };
}
