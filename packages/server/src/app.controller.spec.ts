import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { MetaProvider } from './provider/meta/meta.provider';

describe('AppController', () => {
  let appController: AppController;
  const metaProvider = {
    getSiteInfo: jest.fn(),
  };

  beforeEach(async () => {
    metaProvider.getSiteInfo.mockReset();
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        AppService,
        {
          provide: MetaProvider,
          useValue: metaProvider,
        },
      ],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  describe('root', () => {
    it('should return "Hello World!"', () => {
      expect(appController.getHello()).toBe('Hello World!');
    });
  });

  describe('favicon', () => {
    it('redirects favicon.ico to the configured site icon', async () => {
      metaProvider.getSiteInfo.mockResolvedValue({
        favicon: 'https://blog.example.com/static/img/favicon.webp',
      });
      const res = {
        redirect: jest.fn(),
      } as any;

      await appController.getFavicon(res);

      expect(res.redirect).toHaveBeenCalledWith(
        'https://blog.example.com/static/img/favicon.webp',
      );
    });

    it('redirects the caddy-rewritten static favicon path to the configured site icon', async () => {
      metaProvider.getSiteInfo.mockResolvedValue({
        favicon: 'https://blog.example.com/static/img/favicon.webp',
      });
      const res = {
        redirect: jest.fn(),
      } as any;

      await appController.getRewrittenFavicon(res);

      expect(res.redirect).toHaveBeenCalledWith(
        'https://blog.example.com/static/img/favicon.webp',
      );
    });

    it('falls back in order favicon -> authorLogo -> siteLogo -> /logo.svg and avoids redirect loops', async () => {
      metaProvider.getSiteInfo.mockResolvedValue({
        favicon: '',
        authorLogo: '/static/img/author-avatar.webp',
        siteLogo: '/static/img/site-logo.webp',
      });
      const resAuthor = { redirect: jest.fn() } as any;
      await appController.getFavicon(resAuthor);
      expect(resAuthor.redirect).toHaveBeenCalledWith('/static/img/author-avatar.webp');

      metaProvider.getSiteInfo.mockResolvedValue({
        favicon: '',
        authorLogo: '',
        siteLogo: '/static/img/site-logo.webp',
      });
      const resSite = { redirect: jest.fn() } as any;
      await appController.getFavicon(resSite);
      expect(resSite.redirect).toHaveBeenCalledWith('/static/img/site-logo.webp');

      metaProvider.getSiteInfo.mockResolvedValue({
        favicon: '',
        authorLogo: '',
        siteLogo: '',
      });
      const resDefault = { redirect: jest.fn() } as any;
      await appController.getFavicon(resDefault);
      expect(resDefault.redirect).toHaveBeenCalledWith('/logo.svg');

      for (const selfTarget of ['/favicon.ico', '/static/img/favicon.ico']) {
        metaProvider.getSiteInfo.mockResolvedValue({
          favicon: selfTarget,
          authorLogo: '/static/img/author-avatar.webp',
        });
        const resLoopWithAuthor = { redirect: jest.fn() } as any;
        await appController.getFavicon(resLoopWithAuthor);
        expect(resLoopWithAuthor.redirect).toHaveBeenCalledWith('/static/img/author-avatar.webp');

        metaProvider.getSiteInfo.mockResolvedValue({
          favicon: selfTarget,
        });
        const resLoopDefault = { redirect: jest.fn() } as any;
        await appController.getFavicon(resLoopDefault);
        expect(resLoopDefault.redirect).toHaveBeenCalledWith('/logo.svg');
      }
    });
  });
});
