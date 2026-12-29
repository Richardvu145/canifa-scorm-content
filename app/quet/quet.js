/*
 * Quét mã vạch trên mác sản phẩm ngay trong app đã cài (Vũ duyệt 29/12/2026).
 * Khung app của Google không dùng được camera, nên trang vỏ hiện camera thành một lớp phủ rồi tự đóng khi nhận ra mã.
 * Mã vạch được đọc ngay trên máy bằng zxing-wasm (MIT, thư mục lib-3.1.9), không gửi hình ra ngoài lúc đang ngắm.
 *   CanifaScan.warm()            nạp sẵn bộ đọc (khoảng 0,4 MB, máy giữ lại cho lần sau)
 *   CanifaScan.open(done)        done({ barcode, image }) | done({ closed: 'x' | 'blocked' })   image = JPEG base64 phần đang thấy trên màn hình
 *   CanifaScan.stop()            trả camera lại cho máy. Giữa hai lần quét camera chỉ tạm nghỉ, để máy không hỏi quyền lại mỗi lần (Vũ 29/12/2026 23:10)
 */
(function () {
  var LIB = new URL('lib-3.1.9/', document.currentScript.src).href;
  var IDLE = 10 * 60 * 1000; // nobody scans for this long: the camera is given back
  var reader = null, now = null, kept = null, idle = 0;

  function stop() {
    clearTimeout(idle);
    if (kept) kept.getTracks().forEach(function (t) { t.stop(); });
    kept = null;
  }
  function rest() {
    clearTimeout(idle);
    if (!kept) return;
    kept.getVideoTracks()[0].enabled = false;
    idle = setTimeout(stop, IDLE);
  }
  /** The camera of the last scan when it still gives pictures, else a new one: only then does the phone ask. */
  async function camera(video) {
    clearTimeout(idle);
    var track = kept && kept.getVideoTracks()[0];
    if (track && track.readyState === 'live') {
      track.enabled = true;
      video.srcObject = kept;
      var shown = await new Promise(function (ok) {
        var late = setTimeout(function () { ok(false); }, 1500);
        video.addEventListener('playing', function () { clearTimeout(late); ok(!track.muted); }, { once: true });
        video.play().catch(function () {});
      });
      if (shown) return kept;
    }
    stop();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('none');
    var got = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
    stop(); kept = got;
    video.srcObject = kept;
    await video.play().catch(function () {});
    return kept;
  }

  function warm() {
    return reader || (reader = new Promise(function (ok, no) {
      var s = document.createElement('script');
      s.src = LIB + 'reader.js'; s.onload = ok; s.onerror = function () { no(new Error('reader')); };
      document.head.appendChild(s);
    }).then(function () {
      return window.ZXingWASM.prepareZXingModule({ overrides: { locateFile: function (p) { return LIB + p; } }, fireImmediately: true });
    }).catch(function (e) { reader = null; throw e; }));
  }

  var css = '#scan{position:fixed;inset:0;z-index:20;background:#000;color:#fff;overflow:hidden}' +
    '#scan video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}' +
    '#scan header{position:absolute;left:0;right:0;top:0;display:flex;align-items:center;padding:calc(6px + env(safe-area-inset-top)) 8px 6px 16px;background:rgba(0,0,0,.55)}' +
    '#scan b{flex:1;font-size:16px}#scan button{font:inherit;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}' +
    '#scan button:focus-visible{outline:3px solid #fff;outline-offset:2px}' +
    '#scan .x{min-width:48px;min-height:48px;border:0;background:none;font-size:26px;line-height:1}' +
    '#scan .frame{position:absolute;left:50%;top:46%;width:min(74vw,46vh);height:min(112vw,62vh);transform:translate(-50%,-50%);border:3px solid #fff;border-radius:16px;box-shadow:0 0 0 200vmax rgba(0,0,0,.38);pointer-events:none}' +
    '#scan.ok .frame{border-color:#34D399}' +
    '#scan footer{position:absolute;left:0;right:0;bottom:0;display:grid;gap:10px;justify-items:center;padding:10px 16px calc(14px + env(safe-area-inset-bottom));background:rgba(0,0,0,.55);text-align:center}' +
    '#scan p{margin:0;font-size:15px;line-height:1.4;max-width:30em}' +
    '#scan .row{display:flex;gap:10px}#scan .row button{min-height:48px;padding:0 20px;border:2px solid #fff;border-radius:24px;background:rgba(0,0,0,.3);font-weight:700}' +
    '#scan [hidden]{display:none}';

  function open(done) {
    if (now) return;
    var box = document.createElement('div'), closed = false, stream = null, last = '', busy = false;
    box.id = 'scan'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Quét mác sản phẩm');
    box.innerHTML = '<style>' + css + '</style><video playsinline muted autoplay></video><div class="frame"></div>' +
      '<header><b>Quét mác sản phẩm</b><button type="button" class="x" aria-label="Đóng">×</button></header>' +
      '<footer><p role="status">Đang mở camera…</p><div class="row"><button type="button" class="torch" aria-pressed="false" hidden>Bật đèn</button><button type="button" class="shot" hidden>Chụp luôn</button></div></footer>';
    document.body.appendChild(box);
    var video = box.querySelector('video'), hint = box.querySelector('p'), torch = box.querySelector('.torch'), shot = box.querySelector('.shot');
    var canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });

    function finish(result) {
      if (closed) return;
      closed = true; now = null;
      video.srcObject = null;
      if (torch.getAttribute('aria-pressed') === 'true') stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: false }] }).catch(function () {});
      if (stream) rest();
      document.removeEventListener('visibilitychange', away); document.removeEventListener('keydown', key);
      box.remove(); done(result);
    }
    function away() { if (document.hidden && stream) finish({ closed: 'x' }); }
    function key(ev) { if (ev.key === 'Escape') finish({ closed: 'x' }); }
    now = finish;
    document.addEventListener('visibilitychange', away); document.addEventListener('keydown', key);
    box.querySelector('.x').addEventListener('click', function () { finish({ closed: 'x' }); });
    box.querySelector('.x').focus({ preventScroll: true });

    /** The part of the camera picture that is on the screen, at most `max` pixels long. */
    function grab(max) {
      var vw = video.videoWidth, vh = video.videoHeight, k = Math.max(box.clientWidth / vw, box.clientHeight / vh);
      var w = box.clientWidth / k, h = box.clientHeight / k, s = Math.min(1, max / Math.max(w, h));
      canvas.width = Math.round(w * s); canvas.height = Math.round(h * s);
      ctx.drawImage(video, (vw - w) / 2, (vh - h) / 2, w, h, 0, 0, canvas.width, canvas.height);
    }
    function photo() { grab(1600); return canvas.toDataURL('image/jpeg', 0.82).split(',')[1]; }
    shot.addEventListener('click', function () { if (video.videoWidth) finish({ barcode: '', image: photo() }); });

    async function look() {
      if (closed || busy) return;
      busy = true;
      try {
        if (video.readyState >= 2) {
          grab(1280);
          var found = (await window.ZXingWASM.readBarcodes(ctx.getImageData(0, 0, canvas.width, canvas.height), { formats: ['EAN13'], tryHarder: true, maxNumberOfSymbols: 2 }))
            .filter(function (r) { return r.isValid && /^\d{13}$/.test(r.text); });
          if (closed) return;
          if (found.length > 1 && found[0].text !== found[1].text) { hint.textContent = 'Có hai mác trong khung, bạn để lại một mác thôi nhé.'; last = ''; }
          else if (found.length && found[0].text === last) { // two pictures in a row say the same
            box.classList.add('ok');
            return finish({ barcode: last, image: photo() });
          } else last = found.length ? found[0].text : '';
        }
      } catch (e) { hint.textContent = 'Máy chưa đọc được mã vạch, bạn bấm Chụp luôn giúp mình nhé.'; return; } finally { busy = false; }
      setTimeout(look, last ? 0 : 60);
    }

    (async function () {
      try {
        stream = await camera(video);
        if (closed) { video.srcObject = null; if (!now) stop(); return; }
      } catch (e) {
        if (closed) return;
        hint.textContent = e && e.name === 'NotAllowedError'
          ? 'App chưa được dùng camera. Bạn mở Cài đặt của điện thoại, cho phép Camera rồi quét lại. Lúc này bạn có thể gửi ảnh mác.'
          : 'Chưa mở được camera trên máy này. Bạn gửi ảnh mác giúp mình nhé.';
        torch.hidden = true; shot.hidden = false; shot.textContent = 'Gửi ảnh mác';
        shot.addEventListener('click', function () { finish({ closed: 'blocked' }); });
        return;
      }
      hint.textContent = 'Để cả mác nằm trong khung, thấy rõ mã vạch và dòng mã sản phẩm. Máy tự nhận, không cần bấm.';
      shot.hidden = false;
      var track = stream.getVideoTracks()[0], can = track.getCapabilities ? track.getCapabilities() : {};
      if ((can.focusMode || []).indexOf('continuous') >= 0) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(function () {});
      if (can.torch) {
        torch.hidden = false;
        torch.addEventListener('click', function () {
          var on = torch.getAttribute('aria-pressed') !== 'true';
          track.applyConstraints({ advanced: [{ torch: on }] }).then(function () { torch.setAttribute('aria-pressed', String(on)); torch.textContent = on ? 'Tắt đèn' : 'Bật đèn'; }).catch(function () { torch.hidden = true; });
        });
      }
      warm().then(look, function () { if (!closed) hint.textContent = 'Mạng yếu nên chưa quét được mã vạch. Bạn để cả mác trong khung rồi bấm Chụp luôn nhé.'; });
    })();
  }

  window.CanifaScan = { warm: warm, open: open, stop: function () { if (now) now({ closed: 'x' }); stop(); } };
})();
