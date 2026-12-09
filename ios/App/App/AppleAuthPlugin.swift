import AuthenticationServices
import Capacitor
import CryptoKit
import UIKit

/**
 Sign in with Apple (지침 4.8). JS 에서 `AppleAuth.signIn({ nonce })` 로 부른다.

 ## 흐름 (서버 쪽은 `src/server/apple.ts`)
 1. 웹이 서버에서 받은 **원본 nonce** 를 넘긴다. 여기서 SHA-256(소문자 hex) 으로 바꿔 애플 요청에 싣는다.
    애플은 그 해시를 신원 토큰의 `nonce` 에 그대로 넣고, 서버는 쿠키의 원본을 해시해 비교한다.
 2. 신원 토큰 · 인증 코드 · (첫 로그인일 때만) 이름을 돌려준다. **이메일은 넘기지 않는다** —
    서버가 저장하지 않는다(`drizzle/0020_apple_login.sql` 주석).
 3. 사용자가 창을 닫으면 `CANCELED` 로 거절한다 — 웹은 이걸 오류로 보여주지 않는다.
 */
@objc(AppleAuthPlugin)
public class AppleAuthPlugin: CAPPlugin, CAPBridgedPlugin,
    ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    public let identifier = "AppleAuthPlugin"
    public let jsName = "AppleAuth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "signIn", returnType: CAPPluginReturnPromise),
    ]

    /// 창이 떠 있는 동안의 호출 — 연타하면 두 번째는 거절한다
    private var pending: CAPPluginCall?
    /// 창이 끝날 때까지 잡아 둔다 — 지역 변수로 두면 풀려서 대리자가 불리지 않을 수 있다
    private var controller: ASAuthorizationController?

    @objc func signIn(_ call: CAPPluginCall) {
        guard let nonce = call.getString("nonce"), !nonce.isEmpty else {
            call.reject("nonce 가 없다", "BAD_REQUEST")
            return
        }
        guard pending == nil else {
            call.reject("이미 진행 중이다", "BUSY")
            return
        }
        pending = call

        let request = ASAuthorizationAppleIDProvider().createRequest()
        // 이메일은 요청하지 않는다 — 저장하지 않을 값은 묻지 않는다. 이름은 닉네임 한 번에만 쓴다.
        request.requestedScopes = [.fullName]
        request.nonce = Self.sha256Hex(nonce)

        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            let controller = ASAuthorizationController(authorizationRequests: [request])
            controller.delegate = self
            controller.presentationContextProvider = self
            self.controller = controller
            controller.performRequests()
        }
    }

    public func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        bridge?.webView?.window ?? ASPresentationAnchor()
    }

    public func authorizationController(controller: ASAuthorizationController,
                                        didCompleteWithAuthorization authorization: ASAuthorization) {
        guard let call = pending else { return }
        pending = nil
        self.controller = nil

        guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
              let tokenData = credential.identityToken,
              let identityToken = String(data: tokenData, encoding: .utf8) else {
            call.reject("신원 토큰이 없다", "NO_TOKEN")
            return
        }

        var result: [String: Any] = ["identityToken": identityToken]
        if let codeData = credential.authorizationCode,
           let code = String(data: codeData, encoding: .utf8) {
            result["authorizationCode"] = code
        }
        if let given = credential.fullName?.givenName { result["givenName"] = given }
        if let family = credential.fullName?.familyName { result["familyName"] = family }
        call.resolve(result)
    }

    public func authorizationController(controller: ASAuthorizationController,
                                        didCompleteWithError error: Error) {
        guard let call = pending else { return }
        pending = nil
        self.controller = nil

        if let authError = error as? ASAuthorizationError, authError.code == .canceled {
            call.reject("사용자가 취소했다", "CANCELED")
        } else {
            call.reject(error.localizedDescription, "FAILED")
        }
    }

    /// `src/server/apple.ts` 의 `nonceHash` 와 같아야 한다 (SHA-256 · 소문자 hex)
    private static func sha256Hex(_ value: String) -> String {
        SHA256.hash(data: Data(value.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}
