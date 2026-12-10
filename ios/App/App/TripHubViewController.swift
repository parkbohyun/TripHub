import Capacitor
import UIKit
import WebKit

/**
 앱 안에 둔 플러그인을 등록하고, **스플래시를 첫 화면이 그려질 때까지 붙잡아 두는** 자리.

 npm 으로 설치한 플러그인은 Capacitor 가 알아서 등록하지만, 앱 타깃 안의 Swift 플러그인
 (`SocialAuthPlugin` · `AppleAuthPlugin`)은 직접 등록해야 한다. `Main.storyboard` 의 뷰 컨트롤러 클래스가 이것이다.
 */
class TripHubViewController: CAPBridgeViewController {

    /**
     ## 왜 스플래시를 또 그리는가 — `LaunchScreen.storyboard` 가 있는데

     런치 스크린은 **앱 프로세스가 뜨는 동안만** 보인다. 그 다음 `WKWebView` 가 만들어지는
     순간 사라지는데, 이 앱은 `server.url` 로 **원격 페이지**(`trip.d-hub.kr`)를 연다
     (`capacitor.config.ts`). 즉 런치 스크린이 걷힌 뒤에도 네트워크 왕복이 한 번 더 남아
     있고, 그동안 **빈 웹뷰**가 그대로 보인다. 느린 회선에서는 그게 몇 초다.

     그래서 런치 스크린과 **똑같은 그림**(`Splash` 애셋, 같은 `scaleAspectFill`)을 웹뷰 위에
     덮어 두고, 첫 로드가 끝나면 걷는다. 두 장이 같은 그림이라 경계가 보이지 않고,
     사용자에게는 스플래시 한 장이 이어진 것처럼 보인다.

     ## `@capacitor/splash-screen` 을 쓰지 않은 이유

     그 플러그인을 쓰면 **의존성과 `pod install` 이 늘고**, 숨기는 시점을 웹에서 불러야 한다
     (`SplashScreen.hide()`). 그런데 우리가 숨길 시점은 *웹이 떴을 때* 가 아니라 *웹뷰가
     첫 로드를 끝냈을 때* 이고, 그건 네이티브 쪽에서 이미 알 수 있다. 웹에 숨기는 책임을
     넘기면 **웹이 안 뜨는 바로 그 상황**(서버 다운·오프라인)에서 스플래시가 영원히 남는다.

     ## 반드시 걷힌다

     숨기는 길이 둘이다. 하나가 막혀도 화면이 잠기지 않는다.
      - 첫 로드 종료 (`isLoading` 이 `false` 로 떨어질 때)
      - `Self.maxHold` 초 뒤 강제 (로드가 영영 끝나지 않는 경우)

     로드가 **실패**해도 걷힌다 — Capacitor 가 `errorPath` 로 `offline.html` 을 대신 띄우고
     (`capacitor.config.ts`), 그것도 로드가 끝나는 것이기 때문이다. 오프라인 안내를 스플래시가
     가리면 "다시 시도" 버튼을 누를 수가 없다.
     */
    private var splash: UIView?
    private var spinner: UIActivityIndicatorView?
    private var loadingObservation: NSKeyValueObservation?
    private var holdTimer: Timer?
    private var spinnerTimer: Timer?

    /// 이 시간이 지나면 로드가 안 끝났어도 걷는다. 빈 웹뷰가 보이는 편이 잠긴 화면보다 낫다
    private static let maxHold: TimeInterval = 10
    /// 이만큼 지나도 안 끝나면 **멈춘 게 아니라는 표시**를 띄운다
    private static let spinnerAfter: TimeInterval = 2.5

    /**
     `viewDidLoad` 가 아니라 **여기서** 스플래시를 올린다.

     Capacitor 는 `viewDidLoad` 안에서 웹뷰를 만들고 → `capacitorDidLoad()` 를 부르고 →
     그 다음에 첫 주소를 **로드한다.** 즉 이 자리는 웹뷰가 확실히 존재하면서 아직 로드가
     시작되지 않은 유일한 지점이다. `viewDidLoad` 에서 `super` 를 부른 직후는 구현 순서에
     기대는 것이라, 버전이 바뀌면 조용히 `webView == nil` 이 되어 스플래시가 사라진다.
     */
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(SocialAuthPlugin())
        bridge?.registerPluginInstance(AppleAuthPlugin())

        installSplash()

        /*
         **왼쪽 끝에서 밀면 뒤로 간다** — iOS 앱이라면 당연히 되는 동작인데, `WKWebView` 는
         기본값이 꺼져 있다 (사용자 지적). Capacitor 설정에는 이 항목이 없어서 여기서 켠다.

         Next.js 의 화면 이동은 `history.pushState` 라도 웹뷰의 뒤로/앞으로 목록에 들어가므로
         제스처가 그대로 `popstate` 를 일으키고, 라우터가 이전 화면을 그린다.
         소셜·애플 로그인은 시스템 창(`ASWebAuthenticationSession`·`ASAuthorizationController`)
         에서 끝나 이 목록에 남지 않으므로, 밀어서 인증 도중 화면으로 돌아가는 일은 없다.
         */
        webView?.allowsBackForwardNavigationGestures = true
    }

    // MARK: - 스플래시

    private func installSplash() {
        guard splash == nil, let webView = webView else { return }

        let cover = UIView(frame: view.bounds)
        cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        /*
         런치 스크린의 `systemBackgroundColor` 가 아니라 **그림의 바탕색**을 쓴다.
         `Splash` 는 2732×2732 정사각형이고 `scaleAspectFill` 로도 세로 화면에서는 위아래가
         잘릴 뿐 빈 곳이 생기지 않지만, 한 픽셀이라도 어긋나면 흰 선이 보인다.
         값은 `scripts/gen-icons.mjs` 의 `BRAND`(`#3b6fd4`) 와 같아야 한다.
         */
        cover.backgroundColor = UIColor(red: 0x3b / 255.0, green: 0x6f / 255.0, blue: 0xd4 / 255.0, alpha: 1)
        // 로딩 중의 탭이 아래 웹뷰로 새지 않게 한다 (아직 아무것도 없는 화면을 누르는 셈이다)
        cover.isUserInteractionEnabled = true

        if let image = UIImage(named: "Splash") {
            let art = UIImageView(image: image)
            art.frame = cover.bounds
            art.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            // `LaunchScreen.storyboard` 의 `contentMode` 와 **같아야** 두 장이 이어져 보인다
            art.contentMode = .scaleAspectFill
            art.clipsToBounds = true
            cover.addSubview(art)
        }

        view.addSubview(cover)
        splash = cover

        /*
         첫 로드가 끝나는 순간을 `isLoading` 으로 본다.

         `navigationDelegate` 를 가로채지 않는 이유: 그 자리는 **Capacitor 브리지가 쓰고 있다.**
         우리가 빼앗으면 `errorPath` 처리와 `shouldOverrideLoad`(소셜 로그인 가로채기)가 함께
         죽는다. KVO 는 델리게이트를 건드리지 않고 같은 사실을 알려준다.
         */
        loadingObservation = webView.observe(\.isLoading, options: [.new]) { [weak self] _, change in
            guard change.newValue == false else { return }
            DispatchQueue.main.async { self?.hideSplash() }
        }

        holdTimer = Timer.scheduledTimer(withTimeInterval: Self.maxHold, repeats: false) { [weak self] _ in
            self?.hideSplash()
        }
        spinnerTimer = Timer.scheduledTimer(withTimeInterval: Self.spinnerAfter, repeats: false) { [weak self] _ in
            self?.showSpinner()
        }
    }

    /// 오래 걸릴 때만 나타난다 — 늘 띄우면 빠른 회선에서 깜빡이기만 한다
    private func showSpinner() {
        guard let cover = splash, spinner == nil else { return }
        let indicator = UIActivityIndicatorView(style: .large)
        indicator.color = .white
        indicator.translatesAutoresizingMaskIntoConstraints = false
        cover.addSubview(indicator)
        NSLayoutConstraint.activate([
            indicator.centerXAnchor.constraint(equalTo: cover.centerXAnchor),
            // 그림(가방)이 가운데에 있으므로 아래쪽으로 내려 겹치지 않게 한다
            indicator.bottomAnchor.constraint(equalTo: cover.safeAreaLayoutGuide.bottomAnchor, constant: -64),
        ])
        indicator.startAnimating()
        spinner = indicator
    }

    /// 여러 번 불려도 안전하다 — 숨기는 길이 둘이라 실제로 두 번 불린다
    private func hideSplash() {
        loadingObservation?.invalidate()
        loadingObservation = nil
        holdTimer?.invalidate()
        holdTimer = nil
        spinnerTimer?.invalidate()
        spinnerTimer = nil

        guard let cover = splash else { return }
        splash = nil
        spinner = nil

        UIView.animate(withDuration: 0.25, animations: { cover.alpha = 0 }) { _ in
            cover.removeFromSuperview()
        }
    }

    deinit {
        loadingObservation?.invalidate()
        holdTimer?.invalidate()
        spinnerTimer?.invalidate()
    }
}
