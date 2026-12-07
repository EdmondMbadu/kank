import { uploadAuditMediaBytes } from './audit-media-upload.util';

describe('audit media byte fallback', () => {
  it('materializes the full file and preserves its path, credentials reference, and metadata', async () => {
    const delegate = {};
    const reference = { _delegate: delegate, getDownloadURL: async () => 'audio-url' };
    const ref = jasmine.createSpy('ref').and.returnValue(reference);
    const send = jasmine.createSpy('uploadBytes').and.resolveTo({});
    const file = new File([new Uint8Array(632389)], 'Enregistrement d’appel.m4a');
    const metadata = { contentType: 'audio/mp4', customMetadata: { recordedAtSource: 'uploadTime' } };

    const result = await uploadAuditMediaBytes(
      { storage: { ref } } as any, 'audit-conversations/client-1/audio.m4a', file, metadata, send
    );

    expect(ref).toHaveBeenCalledOnceWith('audit-conversations/client-1/audio.m4a');
    expect(send).toHaveBeenCalledOnceWith(delegate, jasmine.any(Uint8Array), metadata);
    expect(send.calls.mostRecent().args[1].byteLength).toBe(632389);
    expect(await result.ref.getDownloadURL()).toBe('audio-url');
  });

  it('does not send empty or incomplete files', async () => {
    const send = jasmine.createSpy('uploadBytes');
    const file = new File(['audio'], 'audio.m4a');
    spyOn(file, 'arrayBuffer').and.resolveTo(new ArrayBuffer(0));

    await expectAsync(uploadAuditMediaBytes({} as any, 'audio', file, {}, send))
      .toBeRejectedWith(jasmine.objectContaining({ code: 'storage/cannot-slice-blob' }));
    expect(send).not.toHaveBeenCalled();
  });

  it('uploads the full HEIC image bytes while preserving image metadata', async () => {
    const reference = { _delegate: {}, getDownloadURL: async () => 'image-url' };
    const ref = jasmine.createSpy('ref').and.returnValue(reference);
    const send = jasmine.createSpy('uploadBytes').and.resolveTo({});
    const file = new File([new Uint8Array([1, 2, 3, 4])], 'photo.heic', { type: 'image/heic' });
    const metadata = { contentType: file.type, customMetadata: { commentAttachmentType: 'image' } };
    const result = await uploadAuditMediaBytes(
      { storage: { ref } } as any, 'audit-client-comments/client-50/photo.heic', file, metadata, send
    );
    expect(Array.from(send.calls.mostRecent().args[1])).toEqual([1, 2, 3, 4]);
    expect(send.calls.mostRecent().args[2]).toEqual(metadata);
    expect(result.totalBytes).toBe(4);
    expect(await result.ref.getDownloadURL()).toBe('image-url');
  });

  it('keeps an unreadable local file as a failure', async () => {
    const send = jasmine.createSpy('uploadBytes');
    const file = new File(['audio'], 'audio.m4a');
    const error = new DOMException('File unavailable', 'NotReadableError');
    spyOn(file, 'arrayBuffer').and.rejectWith(error);

    await expectAsync(uploadAuditMediaBytes({} as any, 'audio', file, {}, send))
      .toBeRejectedWith(error);
    expect(send).not.toHaveBeenCalled();
  });
});
