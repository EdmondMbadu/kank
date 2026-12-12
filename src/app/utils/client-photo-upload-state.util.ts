import type { AngularFireStorage } from '@angular/fire/compat/storage';
import type { Avatar } from '../models/employee';

/** Keep loading active through both the upload and the client-record write. */
export class ClientPhotoUploadState {
  busy = false;
  progress: number | null = null;
  saving = false;

  async save(
    storage: AngularFireStorage, path: string, file: File,
    persist: (photo: Avatar) => Promise<unknown>
  ): Promise<Avatar | null> {
    if (this.busy) return null;
    this.busy = true;
    this.progress = null;
    this.saving = false;
    let subscription;
    try {
      const task = storage.upload(path, file);
      subscription = task.percentageChanges?.().subscribe({
        next: value => this.progress = typeof value === 'number' && Number.isFinite(value)
          ? Math.max(0, Math.min(100, Math.round(value))) : null,
        error: () => {}, // The awaited task reports the original error.
      });
      const snapshot = await task;
      const downloadURL = await snapshot.ref.getDownloadURL();
      const photo: Avatar = { path, downloadURL, size: String(snapshot.totalBytes) };
      this.saving = true;
      await persist(photo);
      return photo;
    } finally {
      subscription?.unsubscribe();
      this.busy = false;
      this.saving = false;
    }
  }
}
