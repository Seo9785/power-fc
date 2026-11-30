/* 파워지점: '앱으로 설치' 버튼을 항상 보이게 하고,
   크롬이 자동 설치창을 못 띄우는 경우(이미 설치됨, 카톡·삼성 브라우저 등)엔 그 자리에서 방법을 안내 */
(function () {
  const ua = navigator.userAgent;
  const isKakao = /KAKAOTALK/i.test(ua);
  const isSamsung = /SamsungBrowser/i.test(ua);
  const isIOS = /iphone|ipad|ipod/i.test(ua);
  const inApp = isKakao || /NAVER|Instagram|FBAN|FBAV|Line\//i.test(ua);

  function guideHtml() {
    if (inApp) return '<b>지금은 카카오톡(앱 안) 화면이라 설치가 안 돼요.</b><br>오른쪽 위나 아래의 <b>⋮ → 다른 브라우저로 열기</b>를 눌러 크롬에서 다시 열고, 이 버튼을 다시 눌러 주세요.';
    if (isIOS) return '사파리 아래 <b>공유(□↑) → 홈 화면에 추가</b>를 누르세요.<br>사파리가 아니면 사파리로 열어 주세요.';
    if (isSamsung) return '삼성 인터넷: 아래 <b>메뉴(≡) → 현재 페이지 추가 → 홈 화면</b>을 누르세요.<br>또는 크롬으로 열어서 설치해도 돼요.';
    return '크롬 오른쪽 위 <b>⋮ → 앱 설치</b>(또는 <b>홈 화면에 추가</b>)를 누르세요.<br>' +
      '메뉴에 <b>"앱 열기"</b>가 보이면 이미 설치돼 있는 거예요. 홈 화면이나 앱 목록에서 <b>파워지점</b>을 찾아 주세요.';
  }

  function showGuide() {
    let o = document.getElementById('pfInstallGuide');
    if (o) o.remove();
    o = document.createElement('div');
    o.id = 'pfInstallGuide';
    o.style.cssText = 'position:fixed;inset:0;background:rgba(10,20,40,.45);display:flex;align-items:flex-end;justify-content:center;z-index:9999;padding:16px';
    o.innerHTML = '<div style="background:#fff;border-radius:18px;max-width:480px;width:100%;padding:20px 18px;font-size:15px;line-height:1.6;color:#1b2333">' +
      '<div style="font-weight:700;font-size:16px;margin-bottom:8px">홈 화면에 설치하기</div>' + guideHtml() +
      '<button type="button" style="margin-top:16px;width:100%;padding:12px;border:0;border-radius:12px;background:#132651;color:#fff;font-size:15px;font-weight:600">알겠어요</button></div>';
    o.onclick = (e) => { if (e.target === o || e.target.tagName === 'BUTTON') o.remove(); };
    document.body.appendChild(o);
  }

  function wire(btn) {
    if (!btn || btn.dataset.pfWired) return;
    btn.dataset.pfWired = '1';
    btn.classList.remove('hidden');
    // app.js가 setTimeout(0)으로 onclick을 붙이므로 그 뒤에 덮어쓴다
    setTimeout(() => {
      btn.classList.remove('hidden');
      btn.onclick = async () => {
        let dp = null;
        try { dp = deferredPrompt; } catch (e) { /* app.js 변수 없음 */ }
        if (dp) {
          dp.prompt();
          try { const r = await dp.userChoice; if (r && r.outcome === 'accepted') btn.classList.add('hidden'); } catch (e) {}
          try { deferredPrompt = null; } catch (e) {}
        } else {
          showGuide();
        }
      };
    }, 60);
  }

  const scan = () => wire(document.getElementById('installBtn'));
  new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('beforeinstallprompt', () => setTimeout(scan, 0));
  window.addEventListener('appinstalled', () => { const b = document.getElementById('installBtn'); if (b) b.classList.add('hidden'); });
  scan();
})();
