import { BadRequestException } from '@nestjs/common';
import { LocalProvider } from './local.provider';

jest.mock('src/config', () => ({
  config: {
    staticPath: '/tmp/vanblog-static',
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
  promises: {
    mkdir: jest.fn().mockResolvedValue(undefined),
    readFile: jest.fn(),
    writeFile: jest.fn().mockResolvedValue(undefined),
    rm: jest.fn().mockResolvedValue(undefined),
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
  promises: {
    mkdir: jest.Mock;
    readFile: jest.Mock;
    writeFile: jest.Mock;
    rm: jest.Mock;
  };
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
    readDirs.mockReturnValue(['index.html']);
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

    expect(fs.promises.writeFile).toHaveBeenNthCalledWith(
      1,
      '/tmp/vanblog-static/img/cover.png',
      pngBuffer,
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
