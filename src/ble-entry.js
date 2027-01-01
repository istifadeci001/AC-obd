import { BleClient } from '@capacitor-community/bluetooth-le';
import { App } from '@capacitor/app';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';

window.BleClient = BleClient;
window.CapApp = App;

// Servis bildirişləri: köhnə planı silib yenisini qurur.
window.ACOBDNotify = {
  sync: async function (items) {
    let perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') perm = await LocalNotifications.requestPermissions();
    if (perm.display !== 'granted') throw new Error('Bildiriş icazəsi verilməyib');
    const pending = await LocalNotifications.getPending();
    if (pending.notifications.length) await LocalNotifications.cancel({ notifications: pending.notifications.map(n => ({ id: n.id })) });
    if (items.length) await LocalNotifications.schedule({ notifications: items.map(i => ({ id: i.id, title: i.title, body: i.body, schedule: { at: new Date(i.at), allowWhileIdle: true } })) });
  }
};

// Avto-jurnal fayllarini yalniz proqramin oz ACOBD qovlugunda saxla.
window.ACOBDFiles = {
  savePdf: async function (name, base64) {
    if (typeof name !== 'string' || !/^[a-zA-Z0-9_-]+\.pdf$/.test(name)) {
      throw new Error('Invalid ACOBD filename');
    }
    // encoding verilmədikdə məlumat base64 kimi (binar) yazılır.
    return Filesystem.writeFile({ path: 'ACOBD/' + name, data: base64, directory: Directory.Documents, recursive: true });
  },
  saveText: async function (name, data) {
    // Fayl adi yalniz herf, reqem, tire ve alt xett ola biler; yalniz .txt ve .json.
    if (typeof name !== 'string' || !/^[a-zA-Z0-9_-]+\.(txt|json)$/.test(name)) {
      throw new Error('Invalid ACOBD filename');
    }

    try {
      await Filesystem.mkdir({
        path: 'ACOBD',
        directory: Directory.Documents,
        recursive: true
      });
    } catch (error) {
      // Qovluq artiq varsa davam et; basqa xetani gizletme.
      const exists = await Filesystem.stat({
        path: 'ACOBD',
        directory: Directory.Documents
      }).catch(() => null);
      if (!exists) throw error;
    }

    return Filesystem.writeFile({
      path: 'ACOBD/' + name,
      data: String(data),
      directory: Directory.Documents,
      encoding: Encoding.UTF8,
      recursive: true
    });
  },
  appendText: async function (name, data) {
    if (typeof name !== 'string' || !/^[a-zA-Z0-9_-]+\.txt$/.test(name)) {
      throw new Error('Invalid ACOBD filename');
    }
    try {
      await Filesystem.appendFile({
        path: 'ACOBD/' + name,
        data: String(data),
        directory: Directory.Documents,
        encoding: Encoding.UTF8
      });
    } catch (error) {
      // appendFile fayl yoxdursa bəzi platformalarda xəta verir; yalnız bu halda yaradılır.
      const exists = await Filesystem.stat({ path: 'ACOBD/' + name, directory: Directory.Documents }).catch(() => null);
      if (exists) throw error;
      return Filesystem.writeFile({
        path: 'ACOBD/' + name,
        data: String(data),
        directory: Directory.Documents,
        encoding: Encoding.UTF8,
        recursive: true
      });
    }
    return { uri: 'ACOBD/' + name };
  }
};
