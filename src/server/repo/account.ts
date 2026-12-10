import { and, eq, isNull, sql as raw } from 'drizzle-orm';
import { db } from '@/db';
import {
  apnsDevices,
  emailVerifications,
  notificationPrefs,
  passwordResets,
  pushSubscriptions,
  tripMembers,
  trips,
  users,
} from '@/db/schema';
import { badRequest, notFound } from '@/lib/errors';
import { audit } from './audit';

/**
 * 계정 삭제.
 *
 * **`users` 행은 지울 수 없다.** 19개 컬럼이 `users.id` 를 참조하고, 그중 지출·분담·정산은
 * **다른 사람의 정산 근거**다. 내 계정을 지웠다고 남의 정산표가 `?` 로 깨져서는 안 된다.
 * (같은 문제를 `purgeMember` 에서 이미 풀었다 — 재무 기록이 없는 사람만 행을 지운다)
 *
 * 그래서 삭제를 이렇게 정의한다.
 *
 * | | 처리 |
 * |---|---|
 * | 카카오 연결(`kakao_id`) | **NULL** — 다시는 이 계정으로 로그인되지 않는다 |
 * | 이메일 · 비밀번호(`0013`) | **NULL** — 두 번째 로그인 경로도 함께 끊는다 |
 * | 애플 연결(`0020`) | **NULL** + 애플에 연결 해제(revoke) 요청 (`api/me` DELETE) |
 * | 네이버 · 구글 연결(`0024`) | **NULL** — revoke 는 없다(요구도, 보관한 토큰도 없다) |
 * | 닉네임 · 프로필 사진 | 지운다 |
 * | 송금받을 계좌 | 지운다 |
 * | 알림 구독 · 알림 설정 | 지운다 |
 * | 세션 | `token_version` 을 올려 전 기기에서 즉시 끊는다 |
 * | 나 혼자인 여행 | 여행째로 지운다 |
 * | 재무 기록 없는 여행의 멤버 행 | 지운다 |
 * | 재무 기록 있는 여행의 멤버 행 | **남긴다** (표시명이 남의 정산표에 필요하다) |
 * | 지출 · 분담 · 정산 금액 | **남긴다** |
 * | 변경 이력 | 남긴다 (분쟁 근거) |
 *
 * 정산이 남아 있어도 **막지 않는다.** 빚은 상대의 기록이기도 하므로 지우지 않지만,
 * 그걸 이유로 탈퇴를 거부하면 계정을 인질로 잡는 것이다. 대신 미리 알려준다.
 */

export interface DeletionPreview {
  /** 재무 기록이 없어 통째로 사라지는 여행 (나 혼자인 여행) */
  tripsToDelete: { id: string; name: string }[];
  /** 내 흔적만 지우고 남는 여행 */
  tripsToLeave: { id: string; name: string; keepsName: boolean }[];
  /**
   * **먼저 해결해야 하는 것**: 다른 멤버가 있는데 내가 유일한 총무인 여행.
   * 그대로 지우면 그 여행은 정산 확정·삭제를 할 사람이 없어진다.
   */
  blockedTrips: { id: string; name: string }[];
  /** 아직 오가야 할 돈이 있는 여행 (막지는 않는다 — 알려만 준다) */
  unsettledTrips: { id: string; name: string; net: number; baseCurrency: string }[];
  /** 등록된 계좌가 있는지 */
  hasPayoutAccount: boolean;
  /** 알림을 받는 기기 수 */
  devices: number;
}

export async function deletionPreview(userId: string): Promise<DeletionPreview> {
  const rows = await db.execute<{
    trip_id: string;
    name: string;
    base_currency: string;
    my_role: string;
    other_owners: string;
    other_members: string;
    my_records: string;
    net: string;
  }>(raw`
    SELECT
      t.id AS trip_id, t.name, t.base_currency, m.role AS my_role,
      (SELECT count(*) FROM trip_members o
         JOIN users ou ON ou.id = o.user_id
        WHERE o.trip_id = t.id AND o.left_at IS NULL AND ou.kind = 'person'
          AND o.role = 'owner' AND o.user_id <> ${userId})::text AS other_owners,
      /*
        **사람만 센다** (0019). 모임통장의 장부상 계정은 trip_members 에 행이 있어서
        그냥 세면 "나 혼자인 여행" 이 영원히 1명 더로 보인다 → 통째로 지워야 할 여행이
        "나가기" 로 분류되고, 내 데이터뿐인 여행이 빈 껍데기로 남는다.
      */
      (SELECT count(*) FROM trip_members o
         JOIN users ou ON ou.id = o.user_id
        WHERE o.trip_id = t.id AND o.left_at IS NULL AND ou.kind = 'person'
          AND o.user_id <> ${userId})::text AS other_members,
      /*
        이 여행에 내가 남긴 재무 흔적 (하나라도 있으면 표시명을 지울 수 없다).

        expense_payers 를 본다 -- 0011 부터 결제자가 여럿일 수 있고, 대표 결제자가
        아닌 공동 결제자도 지출 상세에 이름으로 남는다. payer_user_id 만 보면 그 이름을
        지워도 되는 것으로 판단해 남의 지출 내역을 ? 로 만든다.
      */
      ((SELECT count(*) FROM expense_payers p
          JOIN expenses e ON e.id = p.expense_id
         WHERE e.trip_id = t.id AND e.deleted_at IS NULL AND p.user_id = ${userId})
       + (SELECT count(*) FROM expense_shares s
            JOIN expenses e2 ON e2.id = s.expense_id
           WHERE e2.trip_id = t.id AND e2.deleted_at IS NULL AND s.user_id = ${userId})
       + (SELECT count(*) FROM settlements st
           WHERE st.trip_id = t.id AND st.status <> 'canceled'
             AND (st.from_user = ${userId} OR st.to_user = ${userId}))
       + (SELECT count(*) FROM contributions c
           WHERE c.trip_id = t.id AND c.deleted_at IS NULL
             AND (c.from_user = ${userId} OR c.to_user = ${userId}))
      )::text AS my_records,
      /*
        순잔액 -- 정산 엔진(netBalances)과 같은 식이어야 한다. 여기서 한 항을 빠뜨리면
        "아직 오가야 할 돈" 이 실제 정산 화면과 다르게 나오고, 사용자는 어느 쪽을 믿어야
        하는지 알 수 없다. 낸 돈은 결제자별로, 오간 돈은 확정 송금 + 보낸 돈 양쪽을 본다.
      */
      (
        COALESCE((SELECT sum(p.paid_amount) FROM expense_payers p
            JOIN expenses e ON e.id = p.expense_id
          WHERE e.trip_id = t.id AND e.deleted_at IS NULL AND p.user_id = ${userId}), 0)
        - COALESCE((SELECT sum(s.share_amount) FROM expense_shares s
            JOIN expenses e2 ON e2.id = s.expense_id
           WHERE e2.trip_id = t.id AND e2.deleted_at IS NULL AND s.user_id = ${userId}), 0)
        + COALESCE((SELECT sum(amount) FROM settlements
           WHERE trip_id = t.id AND status = 'confirmed' AND from_user = ${userId}), 0)
        - COALESCE((SELECT sum(amount) FROM settlements
           WHERE trip_id = t.id AND status = 'confirmed' AND to_user = ${userId}), 0)
        + COALESCE((SELECT sum(amount) FROM contributions
           WHERE trip_id = t.id AND deleted_at IS NULL AND from_user = ${userId}), 0)
        - COALESCE((SELECT sum(amount) FROM contributions
           WHERE trip_id = t.id AND deleted_at IS NULL AND to_user = ${userId}), 0)
      )::text AS net
    FROM trip_members m
    JOIN trips t ON t.id = m.trip_id
    WHERE m.user_id = ${userId} AND m.left_at IS NULL
    ORDER BY t.created_at
  `);

  const preview: DeletionPreview = {
    tripsToDelete: [],
    tripsToLeave: [],
    blockedTrips: [],
    unsettledTrips: [],
    hasPayoutAccount: false,
    devices: 0,
  };

  for (const r of rows) {
    const others = Number(r.other_members);
    const trip = { id: r.trip_id, name: r.name };

    if (others === 0) {
      // 나 혼자인 여행 → 내 데이터뿐이므로 통째로 지운다
      preview.tripsToDelete.push(trip);
      continue;
    }

    // 다른 멤버가 있는데 총무가 나뿐이면, 지우고 나면 그 여행을 관리할 사람이 없다
    if (r.my_role === 'owner' && Number(r.other_owners) === 0) {
      preview.blockedTrips.push(trip);
      continue;
    }

    preview.tripsToLeave.push({ ...trip, keepsName: Number(r.my_records) > 0 });
    const net = Number(r.net);
    if (net !== 0) {
      preview.unsettledTrips.push({ ...trip, net, baseCurrency: r.base_currency });
    }
  }

  const [me] = await db
    .select({ bankName: users.bankName })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  preview.hasPayoutAccount = Boolean(me?.bankName);

  const [devices] = await db.execute<{ n: string }>(raw`
    SELECT ((SELECT count(*) FROM push_subscriptions WHERE user_id = ${userId})
          + (SELECT count(*) FROM apns_devices WHERE user_id = ${userId}))::text AS n
  `);
  preview.devices = Number(devices?.n ?? 0);

  return preview;
}

/**
 * 계정 삭제 실행. 되돌릴 수 없다.
 *
 * 한 트랜잭션으로 처리한다 — 중간에 끊기면 "로그인은 끊겼는데 계좌는 남은" 상태가 된다.
 */
export async function deleteAccount(userId: string): Promise<{ deletedTrips: number }> {
  const [me] = await db
    .select({ nickname: users.nickname, deletedAt: users.deletedAt })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!me) throw notFound('계정을 찾을 수 없습니다');
  if (me.deletedAt) throw badRequest('이미 삭제된 계정입니다');

  const preview = await deletionPreview(userId);

  if (preview.blockedTrips.length > 0) {
    // 자동으로 총무를 넘기지 않는다 — 책임을 동의 없이 남에게 지우는 일이다
    throw badRequest(
      `총무를 넘긴 뒤에 삭제할 수 있습니다: ${preview.blockedTrips
        .map((t) => t.name)
        .join(', ')} (멤버 화면 → 총무 넘기기)`,
    );
  }

  /**
   * 감사 기록은 **트랜잭션 밖에서 먼저** 남긴다. `audit_log` 는 FK 가 없고,
   * 삭제 후에는 이 사람이 누구였는지 알 방법이 없다.
   */
  for (const trip of [...preview.tripsToDelete, ...preview.tripsToLeave]) {
    await audit({
      tripId: trip.id,
      actor: userId,
      action: 'account.delete',
      targetType: 'user',
      targetId: userId,
      diff: {
        nickname: me.nickname,
        trip: trip.name,
        // 여행이 통째로 사라지는지, 멤버 행만 정리되는지
        mode: preview.tripsToDelete.some((t) => t.id === trip.id) ? 'trip-deleted' : 'left',
      },
    });
  }

  await db.transaction(async (tx) => {
    // 1) 나 혼자인 여행은 통째로 (하위 테이블은 CASCADE)
    for (const trip of preview.tripsToDelete) {
      await tx.delete(trips).where(eq(trips.id, trip.id));
    }

    // 2) 남는 여행: 재무 기록이 없으면 멤버 행을 지우고, 있으면 표시명을 남긴 채 나간 처리
    for (const trip of preview.tripsToLeave) {
      /**
       * **모임통장 주인이었으면 남은 총무에게 넘긴다** (0019).
       *
       * `trip_pots.owner_user_id` 는 NOT NULL 이라 비울 수 없고, 비워서도 안 된다 —
       * 공동 계좌에 책임자가 없는 상태가 된다. 거래 기록은 통장의 장부상 계정 앞으로
       * 적혀 있으므로 **한 줄도 바뀌지 않는다.** 여기 오는 여행에는 반드시 다른
       * 총무가 있다 (`blockedTrips` 가 그걸 먼저 걸렀다).
       */
      await tx.execute(raw`
        UPDATE trip_pots SET owner_user_id = (
          SELECT m.user_id FROM trip_members m
            JOIN users u ON u.id = m.user_id
           WHERE m.trip_id = ${trip.id} AND m.left_at IS NULL
             AND u.kind = 'person' AND m.role = 'owner' AND m.user_id <> ${userId}
           ORDER BY m.joined_at LIMIT 1
        ), updated_at = now()
         WHERE trip_id = ${trip.id} AND owner_user_id = ${userId}
      `);

      if (trip.keepsName) {
        await tx
          .update(tripMembers)
          .set({ leftAt: new Date() })
          .where(and(eq(tripMembers.tripId, trip.id), eq(tripMembers.userId, userId)));
      } else {
        await tx
          .delete(tripMembers)
          .where(and(eq(tripMembers.tripId, trip.id), eq(tripMembers.userId, userId)));
      }
    }

    // 3) 알림 관련은 전부 지운다 (남겨두면 지운 계정으로 알림이 계속 간다)
    await tx.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
    await tx.delete(apnsDevices).where(eq(apnsDevices.userId, userId));
    await tx.delete(notificationPrefs).where(eq(notificationPrefs.userId, userId));

    /**
     * 3-1) 메일 확인 토큰도 지운다 (0014).
     *
     * `ON DELETE CASCADE` 는 `users` 행이 **남으므로** 걸리지 않는다. 남겨 두면
     * 탈퇴 직전에 보낸 확인 링크가 살아 있고, 그걸 누르면 탈퇴한 계정의
     * `email_verified_at` 을 채우려 한다 — `users_verified_needs_email_chk`
     * (이메일이 비었으므로)에 걸려 **500** 이 된다.
     *
     * 무효화가 아니라 삭제인 이유: 토큰 행에는 **이메일 주소가 들어 있다.**
     * "지웠다" 는 약속은 그것까지 포함한다 (`email` 을 비우는 것과 같은 이유다).
     */
    await tx.delete(emailVerifications).where(eq(emailVerifications.userId, userId));

    /**
     * 3-2) 비밀번호 재설정 토큰도 지운다 (0015).
     *
     * 남겨 두면 탈퇴 직전에 요청한 재설정 링크가 살아 있고, 그걸로 **탈퇴한 계정에
     * 비밀번호를 다시 심을 수 있다** — `password_hash` 를 비워 로그인을 끊은 것이
     * 되돌려진다. 토큰 행에 이메일 주소가 들어 있는 것도 `email_verifications`
     * 와 같은 이유로 삭제 대상이다.
     */
    await tx.delete(passwordResets).where(eq(passwordResets.userId, userId));

    /**
     * 4) 개인정보를 지우고 로그인을 끊는다.
     *    `kakao_id = NULL` 이 핵심 — 이후 같은 카카오로 로그인하면 **새 계정**이 만들어진다.
     *    `token_version` 을 올려 다른 기기의 세션도 즉시 무효화한다.
     *
     *    **`email`·`password_hash` 도 함께 비운다 (0013).** 안 비우면 로그인 경로가
     *    하나 더 열린 채로 남는다 — 카카오는 끊겼는데 비밀번호로는 계속 들어올 수 있다.
     *    조회 쪽에서도 `deleted_at` 을 보지만(`verifyEmailLogin`), 자격증명 자체를
     *    남겨두는 것은 "지웠다" 는 약속과 다르다. 이메일은 개인정보이기도 하다.
     *    비운 이메일은 **다시 가입에 쓸 수 있다** (부분 유니크 인덱스가 활성 행만 본다).
     */
    await tx
      .update(users)
      .set({
        kakaoId: null,
        /**
         * 애플 연결도 끊는다 (0020). refresh token 은 **호출자가 먼저 읽어 두고**
         * 트랜잭션이 끝난 뒤 애플에 revoke 한다 (`api/me` DELETE) — 네트워크 호출을
         * 트랜잭션 안에 두면 애플이 느릴 때 행 잠금이 그만큼 길어진다.
         */
        appleSub: null,
        appleRefreshToken: null,
        /**
         * 네이버·구글 연결도 끊는다 (0024). **여기를 빠뜨리면 "지웠다" 가 거짓이 된다** —
         * 카카오·애플·비밀번호가 다 비어도 구글 하나가 남아 있으면 그 계정으로 계속
         * 들어올 수 있고, `users_active_needs_login_chk` 는 "수단이 하나 이상" 만
         * 보므로 아무것도 막아 주지 않는다. revoke 는 없다 — 두 프로바이더 모두
         * 애플의 5.1.1(v) 같은 연결 해제 요구가 없고, 보관한 토큰도 없다.
         */
        naverSub: null,
        googleSub: null,
        email: null,
        /**
         * 주소를 비우면서 **확인 기록도 비운다** (0014). 주소가 없는데 확인됨은
         * 있을 수 없는 상태이고, `users_verified_needs_email_chk` 가 빠뜨림을 막는다.
         */
        emailVerifiedAt: null,
        passwordHash: null,
        passwordUpdatedAt: null,
        nickname: '탈퇴한 사용자',
        avatarUrl: null,
        bankName: null,
        accountNo: null,
        lastSeenAt: null,
        tokenVersion: raw`${users.tokenVersion} + 1`,
        deletedAt: new Date(),
      })
      .where(eq(users.id, userId));
  });

  return { deletedTrips: preview.tripsToDelete.length };
}

/** 살아있는 계정인지 (세션 검증에서 쓴다) */
export async function isActiveUser(userId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), isNull(users.deletedAt)))
    .limit(1);
  return Boolean(row);
}
