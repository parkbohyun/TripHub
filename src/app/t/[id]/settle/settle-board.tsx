'use client';

import { Icon } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useUndoableDelete } from '@/components/snackbar';
import { PayRow } from '@/components/pay-row';
import { DuesSection, type DuesRow, type PotView } from './dues-section';
import { Sheet } from '@/components/sheet';
import {
  AMOUNT_INPUT_CLASS,
  Button,
  Card,
  INPUT_CLASS,
  Money,
  SectionTitle,
  SettlementSummary,
} from '@/components/ui';
import type { PayoutAccount } from '@/lib/toss';
import { potBalance, splitPotTransfers } from '@/lib/pot';
import { ShareButton } from '../share-button';

interface Member {
  userId: string;
  displayName: string;
  left: boolean;
}

interface Summary {
  total: number;
  average: number;
  settled: boolean;
  addedAfterFinalize: number;
  balances: {
    userId: string;
    paid: number;
    owed: number;
    /** 이미 보낸 돈 (회비 선입금 등) — 결제액과 섞지 않는다 */
    sent: number;
    received: number;
    net: number;
  }[];
  transfers: { from: string; to: string; amount: number }[];
  snapshot: {
    id: string;
    fromUser: string;
    toUser: string;
    amount: number;
    status: string;
  }[];
}

interface Contribution {
  id: string;
  fromUser: string;
  toUser: string;
  amount: number;
  memo: string | null;
}

export function SettleBoard({
  tripId,
  baseCurrency,
  roundingUnit,
  members,
  summary,
  contributions,
  accounts,
  myUserId,
  isOwner,
  dues,
  pot,
  potUserId,
  iAmPotOwner,
  today,
  myAccountRegistered,
}: {
  tripId: string;
  baseCurrency: string;
  roundingUnit: number;
  /** **사람 멤버만.** 통장은 `pot`·`potUserId` 로 따로 온다 (0019) */
  members: Member[];
  summary: Summary;
  contributions: Contribution[];
  /**
   * 내가 돈을 보낼 상대의 계좌만 들어 있다 (userId → 계좌).
   * 전원의 계좌를 받지 않는 이유는 서버 쪽 주석 참고 (settle/page.tsx).
   */
  accounts: Record<string, PayoutAccount | undefined>;
  myUserId: string;
  isOwner: boolean;
  /* ── 회비 모으기 (0016) — 지출 정산과 **다른 장부**다 (`repo/dues.ts` 주석) ── */
  dues: DuesRow[];
  pot: PotView | null;
  /**
   * 통장의 장부상 계정 id (0019). `summary.balances`·`summary.transfers` 안에서
   * 이 id 를 가진 줄이 통장이다 — 사람처럼 생긴 줄이지만 사람이 아니다.
   */
  potUserId: string | null;
  /** 내가 통장 주인인가 — 통장이 보내는 송금을 대신 표시할 수 있다 */
  iAmPotOwner: boolean;
  /** KST 오늘. 마감 안내를 서버와 같은 기준으로 그린다 */
  today: string;
  /** 내 송금받을 계좌가 등록돼 있는가 — 회비 수령 방식 안내에 쓴다 */
  myAccountRegistered: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /**
   * 이름 찾기 — **통장도 들어간다** (0019).
   *
   * `members` 에는 사람만 있는데(통장을 멤버 칩·분담자·대상자 목록에 넣을 수 없다),
   * 송금 경로와 잔액 목록에는 통장 줄이 나온다. 여기 넣지 않으면 그 줄이 `?` 가 된다.
   * 넣는 곳을 이 한 줄로 고정하고, 통장을 사람처럼 쓰는 자리는 늘리지 않는다.
   */
  const nameOf = useMemo(() => {
    const map = new Map(members.map((m) => [m.userId, m.displayName]));
    if (potUserId && pot) map.set(potUserId, pot.label);
    return map;
  }, [members, potUserId, pot]);

  const finalized = summary.snapshot.length > 0;
  /** 이미 완료된 송금 건수 — 확정 취소 시트가 "이 돈은 어디로 가는지" 를 적는 데 쓴다 */
  const doneCount = summary.snapshot.filter((s) => s.status === 'confirmed').length;
  const maxAbs = Math.max(1, ...summary.balances.map((b) => Math.abs(b.net)));
  const active = useMemo(() => members.filter((m) => !m.left), [members]);
  /** 내 결론 카드와 잔액 목록이 **같은 값**을 쓰게 한 번만 찾는다 */
  const myBalance = summary.balances.find((b) => b.userId === myUserId);

  /**
   * 통장이 끼어 있는 송금과 사람끼리의 송금을 가른다 (`lib/pot.ts`).
   * 서버도 같은 함수를 쓸 수 있게 순수 함수로 빼 두었다 — 두 곳이 다른 말을 하면
   * 화면의 금액과 확정되는 금액이 어긋난다.
   */
  const potSplit = useMemo(
    () => splitPotTransfers(summary.transfers, potUserId ?? undefined),
    [summary.transfers, potUserId],
  );
  const potLeft = potBalance(summary.balances, potUserId ?? undefined);

  /**
   * **내가 대신 조작할 수 있는 쪽인가** (0019).
   *
   * 통장은 로그인하지 않으므로 "보냈어요"·"받았어요" 를 스스로 누를 수 없다.
   * 그 일은 주인이 한다 — 실제 계좌에 접근하는 사람이기 때문이다. 서버도 같은
   * 규칙으로 허용한다(`potActor`). 화면이 더 좁게 막으면 **버튼이 없어서 환급이
   * 멈추고**, 더 넓게 열면 눌렀는데 거부되는 버튼이 생긴다.
   */
  const actsFor = (userId: string) =>
    userId === myUserId || (iAmPotOwner && userId === potUserId);
  /** 통장을 대신해 누르는 것이면 버튼 문구에 적는다 — 내 돈이 아니다 */
  const onBehalfOfPot = (userId: string) => userId !== myUserId && userId === potUserId;

  /**
   * 정산을 모아줄 사람. `null` = 지정 안 함(송금 건수 최소 경로).
   * 확정 전까지만 쓰는 선택이라 서버에 저장하지 않는다 — 확정하면 결과가 스냅샷으로 남는다.
   */
  const [payee, setPayee] = useState<string | null>(null);

  /**
   * 확정 취소 확인 — **네이티브 `confirm()` 이 아니라 시트다.**
   *
   * 삭제는 전부 스낵바 되돌리기인데(`snackbar.tsx` 주석) 확정 취소만 브라우저
   * 대화상자였다. 되돌리기로 만들기는 어렵다 — 취소한 뒤의 상태가 바로 다음 계산에
   * 섞인다. 그래서 확인은 남기되, Play TWA 에서 브라우저 UI 로 그려지지 않는 시트로 묻는다.
   */
  const [cancelOpen, setCancelOpen] = useState(false);

  async function call(key: string, url: string, method = 'POST', body?: unknown) {
    setBusy(key);
    setError(null);
    try {
      const res = await fetch(url, {
        method,
        ...(body === undefined
          ? {}
          : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '처리하지 못했습니다');
        return;
      }
      router.refresh();
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <header className="pb-4">
        <h1 className="text-heading font-bold tracking-tight">정산</h1>
      </header>

      {/*
        내 결론 — **이 화면이 내놓는 답이다.**

        전에는 헤더에 `총 … · 1인 평균 …` 만 있었다. 둘 다 내 숫자가 아니다. 사용자가 이
        탭을 여는 이유는 "내가 얼마를 보내야 하는가" 하나인데, 그 답은 네 번째 섹션
        `개인별 잔액` 안에서 다른 사람들과 같은 모양으로 나왔다 — 여행 홈이 같은 숫자를
        32px 로 보여주고 있었으므로, 정산 탭에 들어오면 **정보가 줄어들었다.**

        여행 홈과 **같은 컴포넌트**를 쓴다 (`SettlementSummary` 주석). 데이터는
        `summary.balances` 에 이미 있어서 서버는 건드리지 않았다.
      */}
      {summary.total > 0 && (
        <div className="pb-6">
          <SettlementSummary
            net={myBalance?.net ?? 0}
            total={summary.total}
            average={summary.average}
            myPaid={myBalance?.paid ?? 0}
            currency={baseCurrency}
            note={roundingUnit > 1 ? `${roundingUnit}원 단위로 맞춤` : undefined}
          />
        </div>
      )}

      {/*
        모임통장 현황 — **회비 섹션보다 위에 둔다** (0019).

        회비는 "걷는 일" 이고 이건 "지금 통장에 얼마가 있고 누가 얼마를 돌려받는가" 다.
        후자가 사용자가 통장을 보는 이유이고, 회비 카드들 아래에 두면 회비가 여러 건인
        모임에서는 스크롤 끝으로 밀린다.

        `summary.total === 0` 분기 밖이다 — 지출이 없어도 걷은 돈은 통장에 있다.
      */}
      {pot && potUserId && (
        <PotCard
          baseCurrency={baseCurrency}
          label={pot.label}
          ownerName={nameOf.get(pot.ownerUserId) ?? '?'}
          ownerLeft={pot.ownerLeft}
          balance={potLeft}
          refunds={potSplit.refunds}
          topUps={potSplit.topUps}
          nameOf={nameOf}
          myUserId={myUserId}
          /** 확정 전이면 아직 **예상** 환급액이다 — 지출이 하나 더 들어오면 바뀐다 */
          finalized={finalized}
        />
      )}

      {/*
        회비 모으기 — **`summary.total === 0` 분기 밖에 둔다.**

        회비는 지출과 무관하게 걷는다 (모임은 지출이 하나도 없는 상태에서 먼저 회비를
        걷는 경우가 흔하다). 아래 분기 안에 넣으면 그때 섹션이 사라져서, 정작 필요한
        순간에 입구가 없어진다.
      */}
      <DuesSection
        tripId={tripId}
        baseCurrency={baseCurrency}
        members={members}
        nameOf={nameOf}
        myUserId={myUserId}
        isOwner={isOwner}
        rows={dues}
        pot={pot}
        today={today}
        myAccountRegistered={myAccountRegistered}
      />

      {summary.total === 0 ? (
        <div className="py-12 text-center">
          <Icon name="wallet" size={36} className="text-(--color-ink-soft) opacity-60" />
          <p className="pt-2 text-body text-(--color-ink-soft)">
            지출을 입력하면 여기서 자동으로 정산됩니다
          </p>
        </div>
      ) : (
        <>
          {/* 확정된 송금이 있으면 그걸 먼저 보여준다 — 합의된 결과가 우선이다 */}
          {finalized && (
            <section className="pb-6" aria-label="확정된 송금">
              {/*
                **전원이 완료한 뒤에도 취소 버튼을 남긴다.**

                전에는 `아직 완료되지 않은 줄이 있을 때` 만 보여줬다. 그래서 정산이
                끝난 뒤 늦은 영수증이 올라오면 총무가 할 수 있는 일이 없었다 — 다시
                확정할 방법도, 지금 확정을 내려놓을 방법도 없었다. 완료된 송금은
                서버가 `이미 주고받은 돈` 으로 옮겨 적으므로 잔액은 그대로다
                (`cancelSettlement` 주석).
              */}
              <SectionTitle
                action={
                  isOwner ? (
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => setCancelOpen(true)}
                      className="px-1.5 py-0.5 text-caption"
                    >
                      확정 취소
                    </Button>
                  ) : undefined
                }
              >
                확정된 송금
              </SectionTitle>
              {/*
                **확정 이후에 지출이 늘었다는 사실은 경고다.**

                전에는 이 문장이 12px 회색으로 목록 **맨 끝**에 있었다. 뜻은 "지금 보이는
                확정 내용이 실제 지출과 다르다" 인데, 그건 정산 분쟁이 생기는 바로 그
                지점이다. 목록을 읽기 **전에** 읽어야 한다.
              */}
              {summary.addedAfterFinalize > 0 && (
                <p className="mb-2 rounded-(--radius-control) bg-(--color-muted) px-3.5 py-2.5 text-meta leading-relaxed">
                  확정 이후 지출 <strong>{summary.addedAfterFinalize}건</strong>이
                  추가됐습니다. 아래 확정 송금은 그 전에 계산된 것이고, 추가분을 포함한 최신
                  계산은 다음 섹션에 있습니다.
                </p>
              )}
              <ul className="space-y-2">
                {summary.snapshot.map((s) => (
                  <li key={s.id}>
                    <TransferCard
                      from={nameOf.get(s.fromUser) ?? '?'}
                      to={nameOf.get(s.toUser) ?? '?'}
                      amount={s.amount}
                      currency={baseCurrency}
                      status={s.status}
                      pay={
                        s.status === 'pending' && actsFor(s.fromUser) ? (
                          <PayRow
                            toName={nameOf.get(s.toUser) ?? '상대'}
                            account={accounts[s.toUser]}
                            amount={s.amount}
                            currency={baseCurrency}
                            /* 통장에서 보내는 줄이면 주인이 통장 계좌에서 실행한다 (0019) */
                            askLabel={
                              onBehalfOfPot(s.fromUser)
                                ? `${nameOf.get(s.toUser) ?? '상대'}님에게 (통장에서)`
                                : undefined
                            }
                            onMarkSent={() => call(s.id, `/api/settlements/${s.id}/sent`)}
                          />
                        ) : s.status === 'pending' && actsFor(s.toUser) ? (
                          /**
                           * 받는 사람도 "보냄" 을 표시할 수 있다 — 상대가 보냈다고 말했지만
                           * 내 통장에서 아직 확인하지 못한 상태를 기록하는 자리다.
                           * 확인까지 됐으면 위의 `받았어요` 가 맞다(그게 잔액을 지운다).
                           */
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-caption leading-relaxed text-(--color-ink-soft)">
                              {nameOf.get(s.fromUser) ?? '상대'}님이 보냈다고 했지만{' '}
                              {onBehalfOfPot(s.toUser) ? '통장에서' : '내 통장에서'} 아직
                              확인하지 못했다면
                            </p>
                            <Button
                              size="sm"
                              state={busy === s.id ? 'loading' : 'idle'}
                              onClick={() => call(s.id, `/api/settlements/${s.id}/sent`)}
                              className="px-2.5 py-1.5 text-caption"
                            >
                              아직 확인 못 함
                            </Button>
                          </div>
                        ) : undefined
                      }
                      /**
                       * 받는 사람은 **`보냈어요` 를 기다리지 않는다.**
                       *
                       * 전에는 `status === 'sent'` 일 때만 `받았어요` 를 보여줬다. 그런데 서버는
                       * 처음부터 `pending` 에서도 확인을 허용하고 있었다 — 화면이 혼자 막고 있었고,
                       * 보낸 사람이 표시를 잊으면 정산이 며칠씩 멈췄다.
                       * 받는 사람에게는 `받았어요` 가 기본이다(돈이 왔는지 아는 사람이니까).
                       * 보낸 것만 먼저 기록하고 싶으면 위의 `아직 확인 못 함` 을 쓴다.
                       */
                      action={
                        s.status === 'confirmed' || s.status === 'canceled'
                          ? undefined
                          : actsFor(s.toUser) ? (
                          <ActionButton
                            busy={busy === s.id}
                            onClick={() => call(s.id, `/api/settlements/${s.id}/confirm`)}
                          >
                            {/* 통장이 받는 줄이면 주인이 통장 입금을 확인한다 (0019) */}
                            {onBehalfOfPot(s.toUser) ? '통장에 들어왔어요' : '받았어요'}
                          </ActionButton>
                        ) : s.status === 'pending' && actsFor(s.fromUser) ? (
                          <ActionButton
                            busy={busy === s.id}
                            onClick={() => call(s.id, `/api/settlements/${s.id}/sent`)}
                          >
                            {onBehalfOfPot(s.fromUser) ? '통장에서 보냈어요' : '보냈어요'}
                          </ActionButton>
                        ) : undefined
                      }
                    />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* 현재 계산 기준 송금 경로 */}
          {/*
            제목이 `보낼 돈` 이 아니라 `송금 경로` 인 이유: 위의 결론 카드가 이미
            `보낼 돈 −369,500` 으로 **내 할 일**을 말한다. 같은 말을 섹션 제목으로 또
            쓰면 한 화면에 `보낼 돈` 이 두 번 나오고, 둘이 다른 것을 가리킨다(내 순잔액 /
            전원의 송금 목록). 이 섹션이 보여주는 것은 **누가 누구에게 보내는가**다.
          */}
          <section className="pb-6" aria-label={finalized ? '최신 계산' : '송금 경로'}>
            <SectionTitle>{finalized ? '최신 계산 (미확정)' : '송금 경로'}</SectionTitle>
            {potSplit.between.length === 0 ? (
              <Card>
                <p className="flex items-center justify-center gap-1.5 py-2 text-center text-body font-semibold text-(--color-plus)">
                  <Icon name="check" size={18} strokeWidth={2.25} />
                  {summary.transfers.length === 0 ? '정산 완료' : '사람끼리 오갈 돈 없음'}
                </p>
                {summary.transfers.length > 0 && (
                  /* 통장 환급만 남은 상태 — "정산 완료" 로 적으면 거짓이 된다 */
                  <p className="pt-1 text-center text-caption text-(--color-ink-soft)">
                    남은 것은 모임통장에서 각자에게 돌려줄 돈입니다 (위 통장 카드).
                  </p>
                )}
              </Card>
            ) : (
              <TransferGroups
                /**
                 * **통장이 보내는 환급은 여기서 뺀다** (0019) — 위의 통장 카드가
                 * 그 목록을 "예상 환급액" 으로 이미 보여줬다. 두 곳에 같은 줄을 깔면
                 * 한 화면에 같은 금액이 두 번 서고, 한쪽은 예상이고 한쪽은 할 일처럼
                 * 보인다. 통장으로 더 걷을 돈(`topUps`)도 같은 이유로 통장 카드에 있다.
                 */
                transfers={potSplit.between}
                nameOf={nameOf}
                myUserId={myUserId}
                accounts={accounts}
                currency={baseCurrency}
                /** 확정 전이면 이 목록이 곧 할 일이고, 확정 뒤면 아직 합의되지 않은 계산이다 */
                tentative={finalized}
              />
            )}

            {isOwner && !finalized && summary.transfers.length > 0 && (
              <>
                <PayeePicker
                  members={active}
                  nameOf={nameOf}
                  myUserId={myUserId}
                  value={payee}
                  onChange={setPayee}
                />
                <Button
                  variant="primary"
                  size="lg"
                  block
                  state={busy === 'finalize' ? 'loading' : 'idle'}
                  loadingLabel="확정 중…"
                  onClick={() =>
                    call(
                      'finalize',
                      `/api/trips/${tripId}/settlement/finalize`,
                      'POST',
                      // 지정하지 않으면 본문을 보내지 않는다 — 서버가 건수 최소 경로로 확정한다
                      payee ? { payeeUserId: payee } : undefined,
                    )
                  }
                  className="mt-3"
                >
                  이 내용으로 정산 확정
                </Button>
              </>
            )}
          </section>

          {/* 보낸 돈 — 회비를 미리 걷는 경우가 여기로 들어온다 */}
          <ContributionSection
            tripId={tripId}
            baseCurrency={baseCurrency}
            members={active}
            nameOf={nameOf}
            myUserId={myUserId}
            isOwner={isOwner}
            rows={contributions}
            /**
             * **모임통장도 한쪽이 될 수 있다** (0019) — 여행 중에 통장에서 누군가에게
             * 미리 돌려주는 일이 실제로 있다. 적을 자리가 없으면 정산 확정 때 금액이
             * 겹친다. 다만 통장을 대신 적을 수 있는 사람은 주인과 총무뿐이다(서버도
             * 같은 규칙) — 그래서 그 두 사람에게만 칩을 보여준다.
             */
            potParty={
              pot && potUserId && (iAmPotOwner || isOwner)
                ? { userId: potUserId, label: pot.label }
                : null
            }
          />

          {/*
            개인별 잔액 — 접어두지 않고 막대로 한눈에.

            **막대는 0 을 가운데 두고 양쪽으로 자란다.** 전에는 전부 왼쪽에서 자랐고
            받을 돈/보낼 돈을 **색으로만** 구분했는데, 초록-빨강은 적록색각이상에서
            거의 같은 색이다(측정: 라이트 ΔE 5.6 · 다크 3.2, 기준 8). 그 경우 막대는
            "길이가 다른 회색 막대" 가 되어 아무 말도 하지 않았다.

            방향을 **위치**로 옮기면 색과 무관하게 읽힌다 — 가운데 왼쪽이면 보낼 돈,
            오른쪽이면 받을 돈. 색은 같은 말을 한 번 더 하는 역할로 내려온다.
          */}
          <section className="pb-6" aria-label="개인별 잔액">
            <SectionTitle>개인별 잔액</SectionTitle>
            <Card className="space-y-3">
              {/*
                범례를 **문장이 아니라 축으로** 적는다. 전에는 "가운데가 0 · 왼쪽 보낼 돈 ·
                오른쪽 받을 돈" 을 매번 읽고 머릿속에서 막대에 대응시켜야 했다. 축 라벨은
                막대와 같은 자리에 있으므로 한 번 보면 끝난다.
              */}
              <div
                aria-hidden
                className="flex items-center justify-between text-caption text-(--color-ink-soft)"
              >
                <span>◀ 보낼 돈</span>
                <span>0</span>
                <span>받을 돈 ▶</span>
              </div>
              {summary.balances.map((b) => {
                const isMe = b.userId === myUserId;
                /**
                 * **통장 줄은 사람 줄과 다르게 읽혀야 한다** (0019).
                 *
                 * 여기 서는 줄 하나는 사람이 아니다. 아이콘과 "통장" 표시 없이 두면
                 * 멤버가 한 명 늘어난 것처럼 보이고, 그게 `0018` 의 증상과 똑같이
                 * 읽힌다 — 그때는 실제로 사람의 잔액이었다는 점만 달랐다.
                 */
                const isPot = b.userId === potUserId;
                return (
                /* 내 줄은 **바탕으로** 구분한다 — 이름 옆 12px "나" 하나로는 네 줄 중에서 찾기 어렵다 */
                <div
                  key={b.userId}
                  className={isMe ? '-mx-2 rounded-(--radius-control) bg-(--color-muted) px-2 py-1.5' : ''}
                >
                  <div className="flex items-baseline justify-between text-body">
                    <span className={isMe ? 'font-semibold' : ''}>
                      {isPot && <Icon name="bank" size={14} className="mr-1 inline" />}
                      {nameOf.get(b.userId) ?? '?'}
                      {isMe && (
                        <span className="pl-1 text-caption font-normal text-(--color-ink-soft)">
                          나
                        </span>
                      )}
                      {isPot && (
                        <span className="pl-1 text-caption font-normal text-(--color-ink-soft)">
                          통장 · 사람 수에 안 들어감
                        </span>
                      )}
                    </span>
                    <Money minor={b.net} currency={baseCurrency} signed size="list" />
                  </div>
                  {/*
                    가장 큰 잔액이 반쪽을 꽉 채운다 (`/ maxAbs * 50`). 양쪽이 **같은 자**를
                    쓰므로 "지훈이 가람보다 얼마나 더" 를 길이로 비교할 수 있다.
                    0 쪽 끝은 각지게 두고 바깥 끝만 둥글린다 — 기준선에 붙어 있다는 표시다.
                  */}
                  <div className="relative mt-1.5 h-2">
                    <div className="h-2 overflow-hidden rounded-full bg-(--color-muted)">
                      {b.net !== 0 && (
                        <span
                          aria-hidden
                          className={`absolute inset-y-0 ${
                            b.net > 0
                              ? 'left-1/2 rounded-r-full bg-(--color-plus)'
                              : 'right-1/2 rounded-l-full bg-(--color-minus)'
                          }`}
                          style={{ width: `${(Math.abs(b.net) / maxAbs) * 50}%` }}
                        />
                      )}
                    </div>
                    {/* 0 기준선 — 막대 위아래로 조금 넘겨 눈금처럼 읽히게 한다 */}
                    <span
                      aria-hidden
                      className="absolute -inset-y-1 left-1/2 w-px -translate-x-1/2 bg-(--color-ink-soft)"
                    />
                  </div>
                  {/*
                    보낸 돈·받은 돈을 결제액과 **따로** 적는다. 둘을 합치면 숫자는 맞지만
                    "왜 이 잔액인지" 를 설명할 수 없다 — 회비를 낸 사람은 결제한 게 아니다.
                  */}
                  {/* 계산 근거는 `--text-meta`(13px)다 — `DESIGN.md` §2 가 이 줄을 위해 둔 등급이다 */}
                  <p className="pt-1 text-meta text-(--color-ink-soft)">
                    낸 돈 <Money minor={b.paid} currency={baseCurrency} /> · 부담{' '}
                    <Money minor={b.owed} currency={baseCurrency} />
                    {/* 통장의 부담은 항상 0 이다 — 왜 0 인지 한 번 말해 둔다 (0019) */}
                    {isPot && b.owed === 0 && (
                      <span> (통장은 분담하지 않습니다)</span>
                    )}
                    {b.sent > 0 && (
                      <>
                        {' · 보냄 '}
                        <Money minor={b.sent} currency={baseCurrency} />
                      </>
                    )}
                    {b.received > 0 && (
                      <>
                        {' · 받음 '}
                        <Money minor={b.received} currency={baseCurrency} />
                      </>
                    )}
                  </p>
                </div>
                );
              })}
            </Card>
          </section>
        </>
      )}

      {error && (
        <p className="pb-4 text-center text-body text-(--color-minus)">{error}</p>
      )}

      <ShareButton tripId={tripId} kind="settle" label="정산 요약 공유" />

      {cancelOpen && (
        <Sheet title="정산 확정을 취소할까요?" onClose={() => setCancelOpen(false)}>
          {/*
            **완료된 돈이 어디로 가는지 적는다.** 전에는 "이력은 남습니다" 였는데,
            전원이 완료한 뒤에도 취소할 수 있게 된 지금은 그 한 줄이 가장 큰 질문의
            답이 되어야 한다 — "이미 받은 돈을 다시 보내야 하나?" 아니다.
          */}
          <p className="pb-4 text-body leading-relaxed text-(--color-ink-soft)">
            확정된 송금 목록이 사라지고 최신 지출 기준으로 다시 계산됩니다.
            {doneCount > 0 ? (
              <>
                {' '}이미 완료된 송금 <strong className="font-semibold">{doneCount}건</strong>은{' '}
                <strong className="font-semibold">이미 주고받은 돈</strong>으로 옮겨 적히므로,
                각자의 잔액은 그대로입니다.
              </>
            ) : null}
          </p>
          <div className="flex gap-2">
            <Button
              variant="danger-solid"
              block
              state={busy === 'cancel' ? 'loading' : 'idle'}
              loadingLabel="취소 중…"
              onClick={() => {
                setCancelOpen(false);
                call('cancel', `/api/trips/${tripId}/settlement`, 'DELETE');
              }}
            >
              확정 취소
            </Button>
            <Button variant="ghost" onClick={() => setCancelOpen(false)}>
              닫기
            </Button>
          </div>
        </Sheet>
      )}
    </>
  );
}

/* ────────────────────────── 모임통장 현황 ────────────────────────── */

/**
 * 모임통장 카드 (0019) — **이 화면에서 통장이 말을 하는 유일한 자리.**
 *
 * ## 왜 필요한가
 *
 * `0018` 까지 통장은 화면에 없었다. 통장 돈은 담당자 한 명의 잔액에 섞여 있었고,
 * 사용자가 본 것은 그 사람의 −560,670 하나뿐이었다 — 통장에 얼마가 남았는지,
 * 누가 얼마를 돌려받는지 어디에도 없었다. 그 질문이 통장을 쓰는 이유다.
 *
 * ## 진행 중에는 **예상 환급액**이다 (요청 항목)
 *
 * 확정 전의 금액은 지출이 하나 들어오면 바뀐다. 그걸 "보낼 돈" 으로 적으면 주인이
 * 그 금액을 실제로 보내 버리고, 다음 지출에서 금액이 어긋난다. 그래서 확정 전에는
 * **예상**이라고 쓰고 송금 버튼을 달지 않는다 — 실제 송금 경로는 정산을 확정할 때
 * `settlements` 스냅샷으로 만들어지고, 그때부터 `확정된 송금` 섹션이 행동을 받는다.
 *
 * 숨기지 않고 보여주는 이유: 금액을 모르면 "지금 걷은 돈으로 충분한가" 를 판단할 수
 * 없고, 그 판단이 여행 중에 필요하다.
 */
function PotCard({
  baseCurrency,
  label,
  ownerName,
  ownerLeft,
  balance,
  refunds,
  topUps,
  nameOf,
  myUserId,
  finalized,
}: {
  baseCurrency: string;
  label: string;
  ownerName: string;
  ownerLeft: boolean;
  /** 통장에 남아 있는 돈. 음수면 통장이 받을 돈이 있다 (회비를 덜 걷은 경우) */
  balance: number;
  refunds: { from: string; to: string; amount: number }[];
  topUps: { from: string; to: string; amount: number }[];
  nameOf: Map<string, string>;
  myUserId: string;
  finalized: boolean;
}) {
  const mine =
    refunds.find((t) => t.to === myUserId)?.amount ??
    (topUps.find((t) => t.from === myUserId)?.amount ?? 0) * -1;

  return (
    <section className="pb-6" aria-label="모임통장">
      <SectionTitle>모임통장</SectionTitle>
      <Card className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <p className="min-w-0 text-body">
            <Icon name="bank" size={16} className="inline" />{' '}
            <strong className="font-semibold">{label}</strong>
            <span className="pl-1.5 text-caption text-(--color-ink-soft)">
              주인 {ownerName}
            </span>
          </p>
          <p className="shrink-0 text-right">
            <span className="block text-caption text-(--color-ink-soft)">
              {balance >= 0 ? '남은 돈' : '모자란 돈'}
            </span>
            <Money minor={Math.abs(balance)} currency={baseCurrency} size="list" />
          </p>
        </div>

        {/*
          주인이 여행을 떠났으면 **말해준다.** 거래 기록은 멀쩡하지만(통장 계정 앞으로
          적혀 있다) 실제 송금을 실행할 사람이 없는 상태다.
        */}
        {ownerLeft && (
          <p className="rounded-(--radius-control) bg-(--color-muted) px-3.5 py-2.5 text-meta leading-relaxed">
            통장 주인이 여행에서 나갔습니다. <strong>회비 모으기 → 모임통장</strong>에서
            주인을 다시 지정해 주세요. 거래 기록은 그대로입니다.
          </p>
        )}

        {/*
          **내 몫을 먼저 적는다.** 이 카드에서 사람들이 찾는 것은 "통장에서 내가 얼마를
          받나" 다. 전원 목록은 그 아래에 접어 둔다 (개인별 잔액 섹션과 같은 처방).
        */}
        {mine !== 0 && (
          <p className="text-body">
            {mine > 0 ? (
              <>
                {finalized ? '내가 받을 돈' : '내 예상 환급액'}{' '}
                <Money
                  minor={mine}
                  currency={baseCurrency}
                  size="list"
                  className="font-semibold text-(--color-plus)"
                />
              </>
            ) : (
              <>
                통장에 더 보낼 돈{' '}
                <Money
                  minor={-mine}
                  currency={baseCurrency}
                  size="list"
                  className="font-semibold text-(--color-minus)"
                />
              </>
            )}
          </p>
        )}

        {refunds.length > 0 && (
          <div>
            <p className="pb-1.5 text-caption font-medium text-(--color-ink-soft)">
              {finalized ? `환급 ${refunds.length}건` : `예상 환급액 ${refunds.length}건`}
            </p>
            <ul className="divide-y divide-(--color-line) rounded-(--radius-control) border border-(--color-line)">
              {refunds.map((t) => (
                <li key={t.to} className="flex items-center justify-between px-3.5 py-2 text-meta">
                  <span className="min-w-0 truncate">
                    {nameOf.get(t.to) ?? '?'}
                    {t.to === myUserId && (
                      <span className="pl-1 text-caption text-(--color-ink-soft)">나</span>
                    )}
                  </span>
                  <Money minor={t.amount} currency={baseCurrency} className="shrink-0" />
                </li>
              ))}
            </ul>
          </div>
        )}

        {topUps.length > 0 && (
          <div>
            <p className="pb-1.5 text-caption font-medium text-(--color-ink-soft)">
              통장으로 더 걷을 돈 {topUps.length}건
            </p>
            <ul className="divide-y divide-(--color-line) rounded-(--radius-control) border border-(--color-line)">
              {topUps.map((t) => (
                <li
                  key={t.from}
                  className="flex items-center justify-between px-3.5 py-2 text-meta"
                >
                  <span className="min-w-0 truncate">
                    {nameOf.get(t.from) ?? '?'}
                    {t.from === myUserId && (
                      <span className="pl-1 text-caption text-(--color-ink-soft)">나</span>
                    )}
                  </span>
                  <Money minor={t.amount} currency={baseCurrency} className="shrink-0" />
                </li>
              ))}
            </ul>
          </div>
        )}

        {/*
          **지금 숫자가 무엇인지 적는다.** 확정 전후로 뜻이 다르다 — 같은 카드가 같은
          모양으로 두 가지를 보여주면 주인이 예상 금액을 실제로 보내 버린다.
        */}
        <p className="text-caption leading-relaxed text-(--color-ink-soft)">
          {finalized ? (
            <>
              정산이 확정됐습니다. 실제 송금은 아래 <strong>확정된 송금</strong>에서
              하고, 통장 쪽 송금은 주인({ownerName})이 표시합니다.
            </>
          ) : (
            <>
              모임이 진행 중이라 <strong>예상 금액</strong>입니다 — 지출이 추가되면
              달라집니다. <strong>정산을 확정</strong>하면 실제 송금 경로가 만들어집니다.
            </>
          )}
        </p>

        {/* 통장 돈은 누구의 개인 잔액에도 섞이지 않는다 — 이 설계의 요점을 한 줄로 */}
        <p className="text-caption leading-relaxed text-(--color-ink-soft)">
          통장 돈은 주인의 개인 잔액과 <strong>완전히 분리</strong>되어 있습니다. 주인을
          바꿔도 지금까지의 통장 거래는 그대로입니다.
        </p>
      </Card>
    </section>
  );
}

/* ────────────────────────── 송금 목록 ────────────────────────── */

/**
 * 송금 경로를 **내 것과 남의 것으로 나눠** 그린다.
 *
 * 전에는 전원의 송금을 한 목록에 같은 크기로 쌓고, 내가 낀 건만 테두리 색을 바꿨다
 * (`highlight`). 그런데 그 차이는 **1px 테두리 색**뿐이라, 세 장이 세로로 쌓이면
 * 내 줄을 찾는 데 눈이 한 번 멈춘다. 개인별 잔액 막대에서 방향을 색이 아니라 **위치**로
 * 옮긴 것과 같은 문제다 (`DESIGN.md` §7·§8).
 *
 * 남의 송금을 지우지는 않는다 — 전체 경로를 봐야 하는 사람이 총무다. 대신 **접는다.**
 * 송금 버튼이 붙는 카드는 어차피 내 것뿐이다(계좌도 내가 보낼 상대만 내려온다 —
 * `page.tsx` 주석).
 */
function TransferGroups({
  transfers,
  nameOf,
  myUserId,
  accounts,
  currency,
  tentative,
}: {
  transfers: { from: string; to: string; amount: number }[];
  nameOf: Map<string, string>;
  myUserId: string;
  accounts: Record<string, PayoutAccount | undefined>;
  currency: string;
  /** 확정 뒤 다시 계산된 목록인가 — 그러면 아직 합의된 값이 아니다 */
  tentative: boolean;
}) {
  const [showOthers, setShowOthers] = useState(false);

  const mine = transfers.filter((t) => t.from === myUserId || t.to === myUserId);
  const others = transfers.filter((t) => t.from !== myUserId && t.to !== myUserId);

  const list = (rows: typeof transfers) => (
    <ul className="space-y-2">
      {rows.map((t) => (
        <li key={`${t.from}-${t.to}-${t.amount}`}>
          <TransferCard
            from={nameOf.get(t.from) ?? '?'}
            to={nameOf.get(t.to) ?? '?'}
            amount={t.amount}
            currency={currency}
            highlight={t.from === myUserId || t.to === myUserId}
            tentative={tentative}
            /**
             * **미확정 계산에는 송금 수단을 붙이지 않는다.**
             *
             * 확정 뒤 지출이 추가되면 같은 사람 쌍이 두 목록에 동시에 나온다. 둘 다
             * 버튼을 달면 한 화면에 `토스로 350,000원 보내기` 와 `토스로 369,500원
             * 보내기` 가 같이 서고, 어느 쪽이 보낼 돈인지 화면이 말해주지 않는다.
             * 합의된 금액은 확정 목록 쪽이다 — 행동은 거기서 한다. 이 목록은
             * "확정을 다시 하면 이렇게 된다" 를 보여주는 정보다.
             */
            pay={
              t.from === myUserId && !tentative ? (
                <PayRow
                  toName={nameOf.get(t.to) ?? '상대'}
                  account={accounts[t.to]}
                  amount={t.amount}
                  currency={currency}
                />
              ) : undefined
            }
          />
        </li>
      ))}
    </ul>
  );

  /** 내 것이 없으면 나눌 이유가 없다 — 남의 송금만 있는 화면에서 빈 그룹 머리말은 소음이다 */
  if (mine.length === 0) {
    return (
      <>
        <p className="px-1 pb-2 text-meta text-(--color-ink-soft)">
          내가 보내거나 받을 돈은 없습니다.
        </p>
        {list(others)}
      </>
    );
  }

  if (others.length === 0) return list(mine);

  return (
    <>
      <p className="px-1 pb-1.5 text-caption font-medium text-(--color-ink-soft)">내가 할 일</p>
      {list(mine)}
      <Button
        variant="link"
        size="sm"
        onClick={() => setShowOthers((v) => !v)}
        aria-expanded={showOthers}
        className="mt-3 px-1 py-0.5 text-caption"
      >
        {showOthers ? '다른 사람들끼리 닫기' : `다른 사람들끼리 (${others.length}건)`}
      </Button>
      {showOthers && <div className="pt-1.5">{list(others)}</div>}
    </>
  );
}

/* ────────────────────────── 정산 받을 사람 지정 ────────────────────────── */

/**
 * 송금 경로를 **한 사람에게 모을지** 고른다.
 *
 * 왜 이 선택이 필요한가: 기본값(건수 최소)은 누가 누구에게 보내는지를 엔진이 정한다.
 * 그런데 실제로 가장 흔한 방식은 "일단 총무에게 다 보내고 총무가 정리" 다. 그때 사람들이
 * 원하는 것은 건수가 아니라 **거래 상대를 한 명으로 고정하는 것**이고, 서로 계좌를 모르는
 * 멤버끼리 송금하게 되는 일도 이 방식이 막아준다.
 *
 * 송금 건수가 늘 수 있다는 사실을 숨기지 않고 적는다 — 고르는 사람이 판단할 수 있어야 한다.
 */
function PayeePicker({
  members,
  nameOf,
  myUserId,
  value,
  onChange,
}: {
  members: Member[];
  nameOf: Map<string, string>;
  myUserId: string;
  value: string | null;
  onChange: (v: string | null) => void;
}) {
  return (
    <div className="pt-3">
      <p className="px-1 pb-1.5 text-caption font-medium text-(--color-ink-soft)">
        정산 받을 사람 (선택)
      </p>
      <div className="flex flex-wrap gap-1.5">
        <Button
          variant="tonal"
          size="sm"
          selected={value === null}
          onClick={() => onChange(null)}
          className="text-caption"
        >
          지정 안 함
        </Button>
        {members.map((m) => (
          <Button
            key={m.userId}
            variant="tonal"
            size="sm"
            selected={value === m.userId}
            onClick={() => onChange(value === m.userId ? null : m.userId)}
            className="text-caption"
          >
            {nameOf.get(m.userId) ?? '?'}
            {m.userId === myUserId ? ' (나)' : ''}
          </Button>
        ))}
      </div>
      <p className="px-1 pt-1.5 text-caption leading-relaxed text-(--color-ink-soft)">
        {value === null
          ? '송금 건수가 가장 적은 경로로 확정합니다.'
          : `${nameOf.get(value) ?? '이 사람'}님이 전부 받고 받을 사람들에게 다시 보냅니다. 송금 건수는 늘어날 수 있습니다.`}
      </p>
    </div>
  );
}

/* ────────────────────────── 보낸 돈 (회비·선입금) ────────────────────────── */

/**
 * 이미 주고받은 돈을 적는 자리.
 *
 * **회비를 위한 별도 기능이 아니다.** 회비는 "미리 보낸 돈" 이고, 정산 엔진은 확정된 송금을
 * 이미 순잔액에 반영한다. 그래서 여기 한 줄을 적으면
 *   - 각자 몫을 덮을 만큼 걷혔으면 → 더 보낼 돈이 없다 (모자란 돈만 정산)
 *   - 더 걷혔으면 → 걷은 사람의 잔액이 음수가 되어 환급 송금이 생긴다
 * 가 계산 규칙 추가 없이 따라온다.
 */
function ContributionSection({
  tripId,
  baseCurrency,
  members,
  nameOf,
  myUserId,
  isOwner,
  rows,
  potParty,
}: {
  tripId: string;
  baseCurrency: string;
  members: Member[];
  nameOf: Map<string, string>;
  myUserId: string;
  isOwner: boolean;
  rows: Contribution[];
  /** 모임통장을 보낸/받은 쪽으로 고를 수 있으면 그 통장 (0019) */
  potParty: { userId: string; label: string } | null;
}) {
  const router = useRouter();
  const deleteWithUndo = useUndoableDelete();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(myUserId);
  const [to, setTo] = useState<string | null>(null);
  const [amountText, setAmountText] = useState('');
  const [memo, setMemo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const amount = Number(amountText.replace(/[^\d]/g, '')) || 0;
  const total = rows.reduce((s, r) => s + r.amount, 0);
  /**
   * 제3자의 송금은 총무만 적을 수 있다 — 서버도 같은 규칙으로 막는다.
   * 통장이 한쪽이면 `potParty` 가 내려온 것 자체가 권한 확인이다 (0019).
   */
  const potIsParty = potParty !== null && (from === potParty.userId || to === potParty.userId);
  const mayRecord = isOwner || potIsParty || from === myUserId || to === myUserId;

  /** 보낸/받은 쪽으로 고를 수 있는 목록 — 사람 + (허용되면) 통장 */
  const parties: { userId: string; label: string; isPot: boolean }[] = [
    ...members.map((m) => ({
      userId: m.userId,
      label: `${m.displayName}${m.userId === myUserId ? ' (나)' : ''}`,
      isPot: false,
    })),
    ...(potParty ? [{ userId: potParty.userId, label: potParty.label, isPot: true }] : []),
  ];

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!to) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/trips/${tripId}/contributions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromUser: from,
          toUser: to,
          amount,
          memo: memo.trim() || null,
        }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '기록하지 못했습니다');
        return;
      }
      setAmountText('');
      setMemo('');
      setOpen(false);
      router.refresh();
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(false);
    }
  }

  /*
    **0건이면 섹션을 제목 없이 한 줄로 접는다.**

    전에는 0건일 때도 제목 + 3줄짜리 안내문이 상시 노출됐다. 그 설명을 읽어야 하는
    순간은 **적으려고 할 때**이지 정산 결과를 보는 동안이 아니다. 안내문은 폼 안으로
    내려보내고, 여기 남는 것은 입구 하나다. (`DuesSection` 과 같은 처방)
  */
  if (rows.length === 0 && !open) {
    return (
      <div className="pb-6">
        <Button
          variant="link"
          size="sm"
          onClick={() => setOpen(true)}
          className="px-1 py-0.5 text-caption"
        >
          + 이미 주고받은 돈 기록
        </Button>
      </div>
    );
  }

  return (
    <section className="pb-6" aria-label="이미 주고받은 돈">
      <SectionTitle
        action={
          <Button
            variant="link"
            size="sm"
            onClick={() => setOpen((v) => !v)}
            className="px-1.5 py-0.5 text-caption"
            aria-expanded={open}
          >
            {open ? '닫기' : '+ 기록 추가'}
          </Button>
        }
      >
        {/*
          `보낼 돈`(정산 송금 경로)과 **한 글자 차이**였다. 두 섹션이 세로로 붙어 있어서
          같은 13px 회색 제목으로는 구분되지 않았다. 여기는 **이미 끝난 일**을 적는 자리다.
        */}
        이미 주고받은 돈{rows.length > 0 ? ` (${rows.length})` : ''}
      </SectionTitle>

      {rows.length > 0 && (
        <Card className="divide-y divide-(--color-line) p-0">
          {rows.map((r) => {
            const mine = r.fromUser === myUserId || r.toUser === myUserId;
            return (
              <div key={r.id} className="flex items-center gap-2 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body">
                    {nameOf.get(r.fromUser) ?? '?'} → {nameOf.get(r.toUser) ?? '?'}
                  </p>
                  {r.memo && (
                    <p className="truncate text-caption text-(--color-ink-soft)">{r.memo}</p>
                  )}
                </div>
                <Money minor={r.amount} currency={baseCurrency} size="list" className="shrink-0" />
                {(isOwner || mine) && (
                  <Button
                    variant="danger"
                    size="sm"
                    aria-label="주고받은 돈 기록 삭제"
                    onClick={() =>
                      deleteWithUndo({
                        deleteUrl: `/api/trips/${tripId}/contributions/${r.id}`,
                        restoreUrl: `/api/trips/${tripId}/contributions/${r.id}/restore`,
                        message: `주고받은 돈 기록을 삭제했습니다`,
                      })
                    }
                    className="px-2 py-1 text-caption"
                  >
                    <Icon name="close" size={16} />
                  </Button>
                )}
              </div>
            );
          })}
          <div className="flex justify-between px-4 py-2.5 text-meta">
            <span className="text-(--color-ink-soft)">합계</span>
            <Money minor={total} currency={baseCurrency} className="font-semibold" />
          </div>
        </Card>
      )}

      {open && (
        <form onSubmit={submit} className="pt-2">
          <Card className="space-y-3">
            {/* 이 설명을 읽어야 하는 순간은 **적으려고 할 때**다. 전에는 섹션에 상시 노출됐다 */}
            <p className="text-caption leading-relaxed text-(--color-ink-soft)">
              회비를 미리 걷었거나 따로 송금했다면 적어 두세요. 각자 낸 만큼 잔액에서 빠지고,
              모자란 돈만 정산됩니다. 남으면 돌려줄 금액으로 잡힙니다.
            </p>

            <div>
              <p className="pb-1.5 text-caption font-medium text-(--color-ink-soft)">보낸 쪽</p>
              <div className="flex flex-wrap gap-1.5">
                {parties.map((party) => (
                  <Button
                    key={party.userId}
                    variant="tonal"
                    size="sm"
                    selected={from === party.userId}
                    onClick={() => {
                      setFrom(party.userId);
                      // 같은 쪽을 양쪽에 고를 수는 없다 (DB CHECK 가 막는다)
                      if (to === party.userId) setTo(null);
                    }}
                    className="text-caption"
                  >
                    {party.isPot && <Icon name="bank" size={14} />}
                    {party.label}
                  </Button>
                ))}
              </div>
            </div>

            <div>
              <p className="pb-1.5 text-caption font-medium text-(--color-ink-soft)">받은 쪽</p>
              <div className="flex flex-wrap gap-1.5">
                {parties
                  .filter((party) => party.userId !== from)
                  .map((party) => (
                    <Button
                      key={party.userId}
                      variant="tonal"
                      size="sm"
                      selected={to === party.userId}
                      onClick={() => setTo(party.userId)}
                      className="text-caption"
                    >
                      {party.isPot && <Icon name="bank" size={14} />}
                      {party.label}
                    </Button>
                  ))}
              </div>
            </div>

            <input
              value={amountText}
              onChange={(e) => setAmountText(e.target.value.replace(/[^\d]/g, '').slice(0, 12))}
              inputMode="numeric"
              placeholder="0"
              aria-label="보낸 금액"
              className={AMOUNT_INPUT_CLASS}
            />
            <input
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              placeholder="메모 (예: 8/1 회비)"
              maxLength={200}
              className={INPUT_CLASS}
            />

            {/*
              적는 순간 확정이라는 사실을 미리 알린다 — 정산 송금과 달리 받는 쪽 확인 단계가
              없다. 그 이유는 서버 주석(`addContribution`) 참고.
            */}
            <p className="text-caption leading-relaxed text-(--color-ink-soft)">
              적으면 바로 잔액에 반영됩니다. 고칠 때는 지우고 다시 적어 주세요.
            </p>

            {!mayRecord && (
              <p className="text-caption text-(--color-minus)">
                내가 주고받은 돈이거나 총무일 때만 적을 수 있습니다.
              </p>
            )}
            {error && <p className="text-meta text-(--color-minus)">{error}</p>}

            <Button
              type="submit"
              variant="primary"
              block
              state={busy ? 'loading' : error ? 'error' : 'idle'}
              loadingLabel="기록 중…"
              disabled={!to || amount <= 0 || !mayRecord}
            >
              기록
            </Button>
          </Card>
        </form>
      )}
    </section>
  );
}

function TransferCard({
  from,
  to,
  amount,
  currency,
  status,
  action,
  pay,
  highlight,
  tentative,
}: {
  from: string;
  to: string;
  amount: number;
  currency: string;
  status?: string;
  action?: React.ReactNode;
  /** 이체 수단(토스 링크·계좌 복사). 카드 아래 줄에 붙는다 — 위 줄은 이미 빽빽하다. */
  pay?: React.ReactNode;
  highlight?: boolean;
  /**
   * 아직 확정되지 않은 계산인가.
   *
   * 확정 뒤 지출이 추가되면 `확정된 송금` 과 `최신 계산` 두 목록이 **동시에** 보이고,
   * 같은 사람 쌍이 다른 금액으로 두 번 나온다. 전에는 두 목록이 같은 카드 모양이라
   * 구분이 13px 회색 섹션 제목뿐이었다 — 카드 자체가 말하게 한다.
   */
  tentative?: boolean;
}) {
  return (
    <div
      className={`rounded-(--radius-card) border bg-(--color-card) ${
        highlight ? 'border-(--color-brand)' : 'border-(--color-line)'
      } ${tentative ? 'border-dashed' : ''}`}
    >
      <div className="flex items-center gap-3 p-4">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-1.5 text-body">
            <span className="font-semibold">{from}</span>
            <span className="text-(--color-ink-soft)">→</span>
            <span className="font-semibold">{to}</span>
            {tentative && (
              <span className="rounded-(--radius-chip) bg-(--color-muted) px-1.5 py-0.5 text-caption font-medium text-(--color-ink-soft)">
                미확정
              </span>
            )}
          </p>
          {status && (
            <p className="text-caption text-(--color-ink-soft)">
              {status === 'pending'
                ? '보내기 대기'
                : status === 'sent'
                  ? '보냄 · 받은 사람 확인 대기'
                  : status === 'confirmed'
                    ? '완료'
                    : '취소됨'}
            </p>
          )}
        </div>
        <Money minor={amount} currency={currency} size="list" className="shrink-0" />
        {action}
      </div>
      {pay && <div className="border-t border-(--color-line) px-4 py-3">{pay}</div>}
    </div>
  );
}

/* ────────────────────────── 이체 수단 ────────────────────────── */

function ActionButton({
  children,
  busy,
  onClick,
}: {
  children: React.ReactNode;
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant="primary"
      size="sm"
      onClick={onClick}
      state={busy ? 'loading' : 'idle'}
      className="text-caption"
    >
      {children}
    </Button>
  );
}
