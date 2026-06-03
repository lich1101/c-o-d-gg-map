import puppeteer from 'puppeteer-extra';
import StealthPlugin from 'puppeteer-extra-plugin-stealth';

let configured = false;

const getPuppeteer = () => {
  if (!configured) {
    puppeteer.use(StealthPlugin());
    configured = true;
  }
  return puppeteer;
};

const getBrowserLaunchOptions = (baseOptions = {}) => ({
  ...baseOptions,
  executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || baseOptions.executablePath
});

export { getPuppeteer, getBrowserLaunchOptions };
