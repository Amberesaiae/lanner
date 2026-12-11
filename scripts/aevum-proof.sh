#!/usr/bin/env bash
# Runs the Lanner payment flows against the deployed contracts and records every tx.
# Needs: cast, jq, and these env vars (values never printed):
#   DEPLOYER_PRIVATE_KEY AGENT_PRIVATE_KEY AGENT_ADDRESS
#   MERCHANT_PRIVATE_KEY MERCHANT_ADDRESS PAYOUT_A_PRIVATE_KEY PAYOUT_A_ADDRESS PAYOUT_B_ADDRESS
# Contract addresses, RPC and explorer come from deployments/44005.json.
set -euo pipefail
cd "$(dirname "$0")/.."
CFG=${DEPLOYMENT_FILE:-deployments/44005.json}
cfg() { jq -er ".$1" "$CFG"; }
RPC=${RPC_URL:-$(cfg network.rpcUrl)}; EXPLORER=$(cfg network.explorerUrl)
TOKEN=$(cfg token.address); REG=$(cfg contracts.payeeRegistry); ROUTER=$(cfg contracts.router); IDS=$(cfg contracts.identityRegistry)
OWNER=$(cast wallet address --private-key "$DEPLOYER_PRIVATE_KEY")
[ "$(cast chain-id --rpc-url "$RPC")" = "$(cfg chainId)" ] || { echo "RPC is not chain $(cfg chainId)" >&2; exit 1; }
OUT=${PROOF_FILE:-docs/aevum-proof.tsv}
units() { cast parse-units "$1" "$(cfg token.decimals)"; }
# Invoice ref = the app's encoding: the id's UTF-8 bytes, right-padded to bytes32 (lanner-domain to_invoice_ref).
inv() { cast format-bytes32-string "$1"; }
N=${INVOICE_START:-1001}   # invoice numbers used: N..N+4

# send LABEL KEY_VAR TO SIG ARGS...  (retries: the testnet has stalled before)
send() {
  local label=$1 keyvar=$2; shift 2
  local r
  for try in 1 2 3 4 5; do
    if r=$(cast send --rpc-url "$RPC" --private-key "${!keyvar}" --json --timeout 180 "$@" 2>/tmp/aevum-proof.err); then
      local h s; h=$(jq -r .transactionHash <<<"$r"); s=$(jq -r .status <<<"$r")
      printf '%s\t%s\t%s\t%s/tx/%s\n' "$label" "$h" "$s" "$EXPLORER" "$h" | tee -a "$OUT"
      [ "$s" = "0x1" ] || { echo "status $s" >&2; exit 1; }
      return
    fi
    echo "retry $try for $label: $(grep -v -i key /tmp/aevum-proof.err | tail -1)" >&2; sleep 15
  done
  exit 1
}
# expect_revert LABEL FROM TO SIG ARGS...  (eth_call, no tx: shows the policy rejecting a payment)
expect_revert() {
  local label=$1 from=$2; shift 2
  if out=$(cast call --rpc-url "$RPC" --from "$from" "$@" 2>&1); then echo "UNEXPECTED SUCCESS: $label" >&2; exit 1; fi
  printf '%s\trejected\t%s\n' "$label" "$(grep -oE '(custom error|revert)[^"]*' <<<"$out" | head -1)" | tee -a "$OUT.rejections"
}

STEP=${1:-all}   # all | setup | pay | rotate | pay-after-rotate | check
if [[ $STEP == check ]]; then echo "chain $(cfg chainId) owner $OWNER router $ROUTER registry $REG identity $IDS token $TOKEN"; exit 0; fi
if [[ $STEP == all || $STEP == setup ]]; then
  send "fund agent gas (0.01 tQDAY)" DEPLOYER_PRIVATE_KEY "$AGENT_ADDRESS" --value 0.01ether
  send "fund merchant gas (0.01 tQDAY)" DEPLOYER_PRIVATE_KEY "$MERCHANT_ADDRESS" --value 0.01ether
  send "merchant registers payout wallet A" MERCHANT_PRIVATE_KEY "$REG" "register(address)" "$PAYOUT_A_ADDRESS"
  send "agent registers identity" AGENT_PRIVATE_KEY "$IDS" "register(string)" "${AGENT_METADATA_URI:-$(jq -r '.demoUrl // ""' "$CFG")/agent.json}"
  send "owner approves router for 1 tUSD8" DEPLOYER_PRIVATE_KEY "$TOKEN" "approve(address,uint256)" "$ROUTER" "$(units 1)"
  send "owner sets agent intent (0.5/invoice, 1/day, 30d)" DEPLOYER_PRIVATE_KEY "$ROUTER" \
    "setIntent(address,uint256,uint256,uint256)" "$AGENT_ADDRESS" "$(units 0.5)" "$(units 1)" "$(( $(date +%s) + 30*86400 ))"
fi
if [[ $STEP == all || $STEP == pay ]]; then
  send "owner pays invoice INV-$N 0.10 tUSD8 (approves payee)" DEPLOYER_PRIVATE_KEY "$ROUTER" \
    "pay(address,bytes32,address,uint256)" "$OWNER" "$(inv INV-$N)" "$MERCHANT_ADDRESS" "$(units 0.10)"
  send "agent pays invoice INV-$((N+1)) 0.25 tUSD8 under intent" AGENT_PRIVATE_KEY "$ROUTER" \
    "pay(address,bytes32,address,uint256)" "$OWNER" "$(inv INV-$((N+1)))" "$MERCHANT_ADDRESS" "$(units 0.25)"
  expect_revert "agent over per-invoice cap (0.75 > 0.5)" "$AGENT_ADDRESS" "$ROUTER" \
    "pay(address,bytes32,address,uint256)" "$OWNER" "$(inv INV-$((N+2)))" "$MERCHANT_ADDRESS" "$(units 0.75)"
  expect_revert "agent replays paid invoice INV-$((N+1))" "$AGENT_ADDRESS" "$ROUTER" \
    "pay(address,bytes32,address,uint256)" "$OWNER" "$(inv INV-$((N+1)))" "$MERCHANT_ADDRESS" "$(units 0.25)"
  expect_revert "agent pays an unregistered address" "$AGENT_ADDRESS" "$ROUTER" \
    "pay(address,bytes32,address,uint256)" "$OWNER" "$(inv INV-$((N+3)))" "$AGENT_ADDRESS" "$(units 0.05)"
fi
if [[ $STEP == all || $STEP == rotate ]]; then
  DIGEST=$(cast call --rpc-url "$RPC" "$REG" "rotationDigest(address,address)(bytes32)" "$MERCHANT_ADDRESS" "$PAYOUT_B_ADDRESS")
  SIG=$(cast wallet sign --no-hash --private-key "$PAYOUT_A_PRIVATE_KEY" "$DIGEST")
  send "payout wallet A signs rotation to wallet B" MERCHANT_PRIVATE_KEY "$REG" "rotate(address,bytes)" "$PAYOUT_B_ADDRESS" "$SIG"
fi
if [[ $STEP == all || $STEP == rotate || $STEP == pay-after-rotate ]]; then
  send "agent pays invoice INV-$((N+4)) 0.05 tUSD8, lands in wallet B" AGENT_PRIVATE_KEY "$ROUTER" \
    "pay(address,bytes32,address,uint256)" "$OWNER" "$(inv INV-$((N+4)))" "$MERCHANT_ADDRESS" "$(units 0.05)"
fi
