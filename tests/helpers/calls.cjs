const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

// Real PeerJS/WebRTC, isolated profiles and local signaling. Only microphone,
// camera and screen capture are replaced by generated audio/video: no device
// permissions, real screen contents or external rooms are used by these tests.
function createCallHarness() {
  const servers = [];
  let browser, baseURL, signalPort;

  function startServer(args, env = {}) {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, args, { cwd:path.join(__dirname, '../..'), env:{...process.env, ...env}, stdio:['ignore','pipe','pipe'] });
      servers.push(child);
      let output = '';
      child.on('error', reject);
      child.on('exit', code => reject(new Error('Test server exited: ' + code + '\n' + output)));
      child.stdout.on('data', data => { output += data; const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)|http:\/\/localhost:(\d+)/); if (match) resolve(Number(match[1] || match[2])); });
      child.stderr.on('data', data => { output += data; });
    });
  }

  async function start() {
    const appPort = await startServer(['server.js'], {PORT:'0'});
    baseURL = 'http://localhost:' + appPort;
    signalPort = await startServer(['-e', 'require("peer").PeerServer({port:0,host:"127.0.0.1"},server=>console.log("http://127.0.0.1:"+server.address().port))']);
    browser = await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL || 'msedge', headless:true});
    return {baseURL};
  }

  async function stop() {
    await browser?.close();
    for (const server of servers) server.kill();
  }

  async function client(t, room, host = false, name = 'Teste', avatar = 'Controle', options = {}) {
    const context = await browser.newContext({viewport:options.viewport || {width:1366,height:900}});
    t.after(() => context.close());
    const errors = [];
    // Never load production account configuration in isolated media/UI tests.
    await context.route('**/account-config.js*', route => route.fulfill({contentType:'text/javascript',body:"window.CAMPOS_ACCOUNTS_CONFIG = Object.freeze({url:'',publishableKey:''});"}));
    const peerSource = fs.readFileSync(path.join(__dirname, '../../node_modules/peerjs/dist/peerjs.min.js'), 'utf8');
    await context.route('https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js', route => route.fulfill({contentType:'text/javascript', body:peerSource + `\n{const OriginalPeer=window.Peer;window.__mediaCalls=0;window.Peer=class extends OriginalPeer{constructor(id,options={}){super(id,{...options,host:'127.0.0.1',port:${signalPort},secure:false,path:'/',config:{...options.config,iceServers:[]}})}call(...args){window.__mediaCalls++;return super.call(...args)}};}`}));
    if (options.initScript) await context.addInitScript(options.initScript);
    await context.addInitScript(() => {
      window.__captureOptions = [];
      window.__microphoneOptions = [];
      window.__captureMode = 'normal';
      window.__makeStream = ({video = false, audio = false, color = '#21573c', tone = 880}) => {
        const tracks = [];
        if (audio) {
          const ctx = new AudioContext(), oscillator = ctx.createOscillator(), gain = ctx.createGain(), destination = ctx.createMediaStreamDestination();
          gain.gain.value = 0.01; oscillator.frequency.value = tone; oscillator.connect(gain).connect(destination); oscillator.start(); ctx.resume(); tracks.push(...destination.stream.getAudioTracks());
        }
        if (video) {
          const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 360;
          const ctx = canvas.getContext('2d'); let frame = 0;
          const paint = () => { ctx.fillStyle = color; ctx.fillRect(0,0,640,360); ctx.fillStyle = '#fff'; ctx.font = '28px sans-serif'; ctx.fillText('Transmissão de teste ' + frame++, 50,180); };
          paint(); const track = canvas.captureStream(15).getVideoTracks()[0];
          const timer = setInterval(() => { if (track.readyState === 'ended') clearInterval(timer); else paint(); }, 65);
          tracks.push(track);
        }
        return new MediaStream(tracks);
      };
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {configurable:true, value:async options => { if (options.audio) window.__microphoneOptions.push(options.audio); return window.__makeStream({...options,color:'#3a479f',tone:440}); }});
      Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {configurable:true, value:async options => {
        window.__captureOptions.push(options);
        if (window.__captureMode === 'denied') throw new DOMException('Denied for test', 'NotAllowedError');
        if (window.__captureMode === 'fail-audio' && options.audio) throw new DOMException('System capture failed for test', 'NotReadableError');
        if (window.__captureMode === 'deferred') return new Promise(resolve => { window.__finishCapture = () => { window.__lateStream = window.__makeStream(options); resolve(window.__lateStream); }; });
        const audio = window.__captureMode === 'no-audio-monitor' && options.video.displaySurface === 'monitor' ? false : options.audio;
        const stream = window.__makeStream({...options,audio});
        const track = stream.getVideoTracks()[0], settings = track.getSettings.bind(track);
        track.getSettings = () => ({...settings(),displaySurface:options.video.displaySurface || 'monitor'});
        return stream;
      }});
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => { if (!dialog.message().startsWith('A sala foi encerrada')) errors.push(dialog.message()); dialog.dismiss(); });
    t.after(() => assert.deepEqual(errors, [], 'No unhandled errors or unexpected dialogs'));
    await page.goto(baseURL + (room ? '/sala.html?sala=' + room + (host ? '&criar=1' : '') : '/'));
    if (room) {
      await page.getByRole('button', {name:avatar, exact:true}).click();
      await page.locator('#name').fill(name);
      await page.locator('#join').click();
      await page.locator('#meeting').waitFor({state:'visible'});
    }
    return page;
  }

  async function count(page, number) {
    await page.waitForFunction(value => document.getElementById('count').textContent === value + ' / 10', number);
  }

  async function remoteScreenReady(page, id) {
    await page.waitForFunction(id => {
      const video = document.getElementById('video-screen-' + id)?.querySelector('video');
      return video && video.readyState >= 2 && video.videoWidth > 32 && video.videoHeight > 32 && !video.paused && screenReceiveHealth.get(id)?.received === true;
    }, id);
  }

  return {
    get baseURL() { return baseURL; },
    start,
    stop,
    client,
    count,
    remoteScreenReady
  };
}

module.exports = { createCallHarness };
