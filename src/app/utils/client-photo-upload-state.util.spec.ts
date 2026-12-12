import { Subject } from 'rxjs';
import { ClientPhotoUploadState } from './client-photo-upload-state.util';
import { RegiserPortalComponent } from '../components/register-portal/register-portal.component';
import { ClientPortalComponent } from '../components/client-portal/client-portal.component';
import { ClientPortalSavingsComponent } from '../components/client-portal-savings/client-portal-savings.component';

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

describe('client photo replacement loading', () => {
  for (const type of [RegiserPortalComponent, ClientPortalComponent, ClientPortalSavingsComponent]) {
    it(`${type.name} waits for upload, URL and save, and ignores repeat selection`, async () => {
      const upload = deferred<any>(), url = deferred<string>(), write = deferred<void>();
      const progress = new Subject<number>();
      const storage = { upload: jasmine.createSpy().and.returnValue({
        then: upload.promise.then.bind(upload.promise), percentageChanges: () => progress.asObservable(),
      }) };
      const data = { updateClientPictureData: jasmine.createSpy().and.returnValue(write.promise) };
      const oldPhoto = { downloadURL: 'old.jpg' };
      const component: any = Object.create(type.prototype);
      Object.assign(component, { client: { uid: 'client', profilePicture: oldPhoto }, storage, data,
        profilePhotoUpload: new ClientPhotoUploadState() });
      const file = new File(['photo'], 'photo.jpg', { type: 'image/jpeg' });
      const files = { item: () => file } as unknown as FileList;
      const work = component.startUpload(files);
      await component.startUpload(files);
      expect(storage.upload).toHaveBeenCalledTimes(1);
      progress.next(55);
      expect(component.profilePhotoUpload.progress).toBe(55);
      expect(component.client.profilePicture).toBe(oldPhoto);
      upload.resolve({ totalBytes: 5, ref: { getDownloadURL: () => url.promise } });
      await Promise.resolve(); await Promise.resolve();
      expect(data.updateClientPictureData).not.toHaveBeenCalled();
      url.resolve('new.jpg');
      for (let tick = 0; tick < 5; tick++) await Promise.resolve();
      expect(data.updateClientPictureData).toHaveBeenCalledTimes(1);
      expect(component.profilePhotoUpload.busy).toBeTrue();
      expect(component.client.profilePicture).toBe(oldPhoto);
      write.resolve();
      await work;
      expect(component.profilePhotoUpload.busy).toBeFalse();
      expect(component.client.profilePicture.downloadURL).toBe('new.jpg');
      expect(progress.observed).toBeFalse();
    });

    for (const stage of ['upload', 'url', 'save']) {
      it(`${type.name} releases loading and preserves the existing photo after ${stage} failure`, async () => {
        spyOn(window, 'alert'); spyOn(console, 'error');
        const error = new Error('offline');
        const oldPhoto = { downloadURL: 'old.jpg' };
        const data = { logClientRegistrationError: jasmine.createSpy(),
          updateClientPictureData: stage === 'save' ? jasmine.createSpy().and.rejectWith(error) : jasmine.createSpy().and.resolveTo() };
        const component: any = Object.create(type.prototype);
        Object.assign(component, { client: { uid: 'client', profilePicture: oldPhoto }, data,
          profilePhotoUpload: new ClientPhotoUploadState(), storage: {
            upload: () => stage === 'upload' ? Promise.reject(error) : Promise.resolve({ totalBytes: 5,
              ref: { getDownloadURL: () => stage === 'url' ? Promise.reject(error) : Promise.resolve('new.jpg') } }),
          } });
        const file = new File(['photo'], 'photo.jpg', { type: 'image/jpeg' });
        await component.startUpload({ item: () => file });
        expect(component.profilePhotoUpload.busy).toBeFalse();
        expect(component.client.profilePicture).toBe(oldPhoto);
        expect(data.logClientRegistrationError).toHaveBeenCalledWith(error, 'profile-photo', 'client');
        expect(window.alert).toHaveBeenCalledWith(jasmine.stringMatching('photo précédente est conservée'));
      });
    }
  }
  for (const type of [RegiserPortalComponent, ClientPortalComponent]) {
    for (const fails of [false, true]) {
      it(`${type.name} keeps house-photo loading active until persistence ${fails ? 'fails' : 'succeeds'}`, async () => {
        spyOn(window, 'alert'); spyOn(console, 'error');
        const write = deferred<void>();
        const oldPhoto = { downloadURL: 'old-house.jpg' };
        const persist = jasmine.createSpy().and.returnValue(write.promise);
        const storage = { upload: jasmine.createSpy().and.resolveTo({
          totalBytes: 5, ref: { getDownloadURL: async () => 'new-house.jpg' },
        }) };
        const component: any = Object.create(type.prototype);
        Object.assign(component, { client: { uid: 'client', homePicture: oldPhoto }, storage,
          data: { updateClientHomePictureData: persist, logClientRegistrationError: jasmine.createSpy() },
          homePhotoUpload: new ClientPhotoUploadState() });
        const file = new File(['photo'], 'house.jpg', { type: 'image/jpeg' });
        const files = { item: () => file } as any;
        const work = component.startHomePictureUpload(files);
        await component.startHomePictureUpload(files);
        for (let tick = 0; tick < 5; tick++) await Promise.resolve();
        expect(storage.upload).toHaveBeenCalledTimes(1);
        expect(persist).toHaveBeenCalledTimes(1);
        expect(component.isHomePictureUploading).toBeTrue();
        expect(component.client.homePicture).toBe(oldPhoto);
        if (fails) write.reject(new Error('offline')); else write.resolve();
        await work;
        expect(component.isHomePictureUploading).toBeFalse();
        expect(component.client.homePicture.downloadURL).toBe(fails ? 'old-house.jpg' : 'new-house.jpg');
      });
    }
  }

});
