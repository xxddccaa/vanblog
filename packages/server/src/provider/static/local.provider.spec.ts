import { BadRequestException } from '@nestjs/common';
import { LocalProvider } from './local.provider';

jest.mock('src/config', () => ({
  config: {
    staticPath: '/tmp/vanblog-static',
    log: '/tmp/vanblog-log',
  },
}));

jest.mock('./checkFile', () => ({
  checkOrCreateFile: jest.fn(),
}));

jest.mock('src/utils/checkFolder', () => ({
  checkOrCreate: jest.fn(),
}));

jest.mock('./readFileList', () => ({
  readDirs: jest.fn(),
}));

jest.mock('fs', () => ({
  readFileSync: jest.fn(),
  writeFileSync: jest.fn(),
  rmSync: jest.fn(),
  mkdirSync: jest.fn(),
  existsSync: jest.fn().mockReturnValue(true),
  promises: {
    mkdir: jest.fn().mockResolvedValue(undefined),
    readFile: jest.fn(),
    writeFile: jest.fn().mockResolvedValue(undefined),
    rename: jest.fn().mockResolvedValue(undefined),
    readdir: jest.fn().mockResolvedValue([]),
    stat: jest.fn().mockResolvedValue({ mtimeMs: 0 }),
    rm: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('compressing', () => ({
  zip: {
    compressDir: jest.fn().mockResolvedValue(undefined),
  },
}));

const { checkOrCreateFile } = jest.requireMock('./checkFile') as {
  checkOrCreateFile: jest.Mock;
};
const { checkOrCreate } = jest.requireMock('src/utils/checkFolder') as {
  checkOrCreate: jest.Mock;
};
const { readDirs } = jest.requireMock('./readFileList') as {
  readDirs: jest.Mock;
};
const fs = jest.requireMock('fs') as {
  readFileSync: jest.Mock;
  writeFileSync: jest.Mock;
  rmSync: jest.Mock;
  mkdirSync: jest.Mock;
  promises: {
    mkdir: jest.Mock;
    readFile: jest.Mock;
    writeFile: jest.Mock;
    rename: jest.Mock;
    readdir: jest.Mock;
    stat: jest.Mock;
    rm: jest.Mock;
  };
};
const compressing = jest.requireMock('compressing') as {
  zip: { compressDir: jest.Mock };
};

describe('LocalProvider', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('rejects custom-page file writes that try to escape the custom page root', async () => {
    const provider = new LocalProvider();

    await expect(provider.createFile('/landing', '../outside.txt')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      provider.updateCustomPageFileContent('/landing', '../../etc/passwd', 'oops'),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(checkOrCreateFile).not.toHaveBeenCalled();
    expect(fs.promises.writeFile).not.toHaveBeenCalled();
    expect(fs.writeFileSync).not.toHaveBeenCalled();
  });

  it('keeps legitimate custom-page file operations inside the dedicated root using async fs.promises', async () => {
    const provider = new LocalProvider();
    readDirs.mockResolvedValue(['index.html']);
    fs.promises.readFile.mockResolvedValue('<html></html>');

    await provider.createFile('/landing', 'index.html');
    await provider.createFolder('/landing', 'assets');
    const files = await provider.getFolderFiles('/landing');
    const content = await provider.getFileContent('/landing', 'index.html');
    await provider.updateCustomPageFileContent('/landing', 'index.html', '<html>updated</html>');

    expect(checkOrCreateFile).toHaveBeenCalledWith(
      '/tmp/vanblog-static/customPage/landing/index.html',
    );
    expect(checkOrCreate).toHaveBeenCalledWith('/tmp/vanblog-static/customPage/landing/assets');
    expect(readDirs).toHaveBeenCalledWith(
      '/tmp/vanblog-static/customPage/landing',
      '/tmp/vanblog-static/customPage/landing',
    );
    expect(fs.promises.readFile).toHaveBeenCalledWith(
      '/tmp/vanblog-static/customPage/landing/index.html',
      { encoding: 'utf-8' },
    );
    expect(fs.promises.writeFile).toHaveBeenCalledWith(
      '/tmp/vanblog-static/customPage/landing/index.html',
      '<html>updated</html>',
      { encoding: 'utf-8' },
    );
    expect(fs.readFileSync).not.toHaveBeenCalled();
    expect(fs.writeFileSync).not.toHaveBeenCalled();
    expect(files).toEqual(['index.html']);
    expect(content).toBe('<html></html>');
  });

  it('flattens img, music, and customPage writes using async fs.promises', async () => {
    const provider = new LocalProvider();
    const pngBuffer = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kJ1cAAAAASUVORK5CYII=',
      'base64',
    );

    await provider.saveImg('../../../tmp/cover.png', pngBuffer, 'img');
    await provider.saveFile('../../../tmp/theme.mp3', Buffer.from('music'), 'music');
    await provider.saveFile('landing/app.js', Buffer.from('console.log(1)'), 'customPage');

    expect(fs.promises.mkdir).toHaveBeenCalledWith('/tmp/vanblog-static/img', {
      recursive: true,
    });
    const [imgTmpPath, writtenImgBuffer] = fs.promises.writeFile.mock.calls[0];
    expect(imgTmpPath).toMatch(/^\/tmp\/vanblog-static\/img\/\.cover\.png\..+\.tmp$/);
    expect(writtenImgBuffer).toBe(pngBuffer);
    expect(fs.promises.rename).toHaveBeenCalledWith(
      imgTmpPath,
      '/tmp/vanblog-static/img/cover.png',
    );
    expect(fs.promises.mkdir).toHaveBeenCalledWith('/tmp/vanblog-static/music', {
      recursive: true,
    });
    expect(fs.promises.writeFile).toHaveBeenNthCalledWith(
      2,
      '/tmp/vanblog-static/music/theme.mp3',
      Buffer.from('music'),
    );
    expect(fs.promises.mkdir).toHaveBeenCalledWith('/tmp/vanblog-static/customPage/landing', {
      recursive: true,
    });
    expect(fs.promises.writeFile).toHaveBeenNthCalledWith(
      3,
      '/tmp/vanblog-static/customPage/landing/app.js',
      Buffer.from('console.log(1)'),
    );
    expect(fs.writeFileSync).not.toHaveBeenCalled();
  });

  it('cleans up the temp file when atomic saveImg rename fails', async () => {
    const provider = new LocalProvider();
    const pngBuffer = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kJ1cAAAAASUVORK5CYII=',
      'base64',
    );
    fs.promises.rename.mockRejectedValueOnce(new Error('EXDEV'));

    await expect(provider.saveImg('cover.png', pngBuffer, 'img')).rejects.toThrow('EXDEV');

    const [tmpPath] = fs.promises.writeFile.mock.calls[0];
    expect(fs.promises.rm).toHaveBeenCalledWith(tmpPath, { force: true });
  });

  it('writes exportAllImg atomically via temp file rename and retains only the 3 newest archives', async () => {
    const provider = new LocalProvider();
    const archiveNames = [
      'export-img-2026-12-20.zip',
      'export-img-2026-12-21.zip',
      'export-img-2026-12-22.zip',
      'export-img-2026-12-23.zip',
      'export-img-2026-12-24.zip',
    ];
    fs.promises.readdir.mockResolvedValueOnce([...archiveNames, 'unrelated.txt']);
    fs.promises.stat.mockImplementation(async (filePath: string) => {
      const idx = archiveNames.findIndex((name) => filePath.endsWith(name));
      return { mtimeMs: (idx + 1) * 1000 };
    });

    const result = await provider.exportAllImg();

    expect(result.success).toBe(true);
    const [srcDir, tmpZipPath] = compressing.zip.compressDir.mock.calls[0];
    expect(srcDir).toBe('/tmp/vanblog-static/img');
    expect(tmpZipPath).toMatch(/^\/tmp\/vanblog-log\/exports\/\.export-img-\d{4}-\d{2}-\d{2}\.zip\..+\.tmp$/);
    expect(fs.promises.rename).toHaveBeenCalledWith(
      tmpZipPath,
      `/tmp/vanblog-log/exports/${result.fileName}`,
    );
    expect(fs.promises.rm).toHaveBeenCalledTimes(2);
    expect(fs.promises.rm).toHaveBeenCalledWith(
      '/tmp/vanblog-log/exports/export-img-2026-12-20.zip',
      { force: true },
    );
    expect(fs.promises.rm).toHaveBeenCalledWith(
      '/tmp/vanblog-log/exports/export-img-2026-12-21.zip',
      { force: true },
    );
  });

  it('cleans up temp export zip when compression fails', async () => {
    const provider = new LocalProvider();
    compressing.zip.compressDir.mockRejectedValueOnce(new Error('disk full'));

    const result = await provider.exportAllImg();

    expect(result.success).toBe(false);
    const [, tmpZipPath] = compressing.zip.compressDir.mock.calls[0];
    expect(fs.promises.rename).not.toHaveBeenCalled();
    expect(fs.promises.rm).toHaveBeenCalledWith(tmpZipPath, { force: true });
  });

  it('removes files and custom-page directories asynchronously via fs.promises.rm', async () => {
    const provider = new LocalProvider();

    await provider.deleteFile('../../../cover.png', 'img');
    await provider.deleteCustomPageFolder('/landing');

    expect(fs.promises.rm).toHaveBeenNthCalledWith(1, '/tmp/vanblog-static/img/cover.png');
    expect(fs.promises.rm).toHaveBeenNthCalledWith(2, '/tmp/vanblog-static/customPage/landing', {
      recursive: true,
      force: true,
    });
    expect(fs.rmSync).not.toHaveBeenCalled();
  });
});
