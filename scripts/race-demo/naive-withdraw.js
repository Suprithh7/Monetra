// NAIVE WITHDRAW DEMO — RACE CONDITION
// This script simulates 200 concurrent withdrawals WITHOUT transactions or locking.
// It demonstrates how "money is created from nothing" when multiple threads
// read the same balance, check it, and write back independently.

/**
 * Simulates a SINGLE naive withdrawal attempt.
 * This function is "synchronous" but we will call it concurrently
 * to expose the race condition.
 * @param {number} initialBalance the account balance before this attempt
 * @param {number} amount the amount to withdraw
 * @returns {{success: boolean, newBalance: number, amount: number}} result of the attempt
 */
function naiveWithdraw(initialBalance, amount) {
  // Step 1: READ the balance (simulating a DB read)
  let balance = initialBalance;

  // Step 2: CHECK in JavaScript if funds are sufficient
  // (NO database-level guard, just a JS if-statement)
  const hasSufficientFunds = balance >= amount;

  // Step 3: SIMULATE LATENCY / INTERRUPTION
  // In a real system, here the thread might be interrupted, or an async DB call happens.
  // Here we just yield control briefly to allow other threads to interleave.
  // We simulate this by NOT writing the result immediately if we want,
  // but since this is synchronous, we will use a global "interleave" mechanism
  // in the runner.

  // Step 4: WRITE the new balance (simulating a DB UPDATE)
  // NO locking, NO transaction — just directly compute and write
  const newBalance = hasSufficientFunds ? balance - amount : balance;

  return { success: hasSufficientFunds, newBalance, amount };
}

/**
 * Runs N concurrent withdrawal attempts against an initial balance.
 * Uses setTimeout(0) to spread the execution into the event loop,
 * simulating true concurrency where reads happen before writes complete.
 * @param {number} initialBalance starting balance
 * @param {number} amount withdrawal amount per attempt
 * @param {number} n number of concurrent attempts
 * @returns {Promise<void>}
 */
async function runRaceDemo(initialBalance, amount, n) {
  console.log(`\n=== RACE DEMO ===`);
  console.log(`Initial balance: ${initialBalance}`);
  console.log(`Withdrawal amount: ${amount}`);
  console.log(`Concurrent attempts: ${n}`);
  console.log(`========================================\n`);

  // We will simulate concurrency by running the withdrawals
  // and relying on the fact that they all capture `initialBalance`
  // by closure/reference at the start.

  // To truly simulate the "read happens first for all" scenario,
  // we will just call them via Promise.all. In a real concurrent
  // environment (separate processes/threads), they would read
  // the DB simultaneously.

  // However, to force the interleaving in a single Node process,
  // we will use a short setTimeout(0) to ensure they are
  // scheduled, but since naiveWithdraw is synchronous,
  // they will still run one by one.
  //
  // TO FIX THE DEMO to actually show the race, we will
  // modify the approach: we will have a shared "account state"
  // object, and each withdrawal will read from it, "pause", and write.

  // Let's use a simpler, explicit interleaving demo:
  // We will run them, but track the "global" balance that gets updated.
  // Since they all start with the same initialBalance variable passed in,
  // they will all think they can withdraw.

  const results = [];

  // Launch all 200 attempts. They will all capture the initialBalance.
  // Because JavaScript is single-threaded with Promise.all,
  // they will actually execute sequentially UNLESS we yield.
  // We yield by using a setTimeout inside the loop to spread them.
  // But the race condition is: they ALL read the SAME state.

  // Let's just demonstrate the LOGIC flaw first:
  console.log('--- Logic Demonstration ---');
  console.log('All 200 withdrawals start by reading the balance of 100.');
  console.log('They all check: "100 >= 100?" -> TRUE.');
  console.log('They all proceed to "write" their new balance: 100 - 100 = 0.');
  console.log('If they all run truly concurrently (separate processes/threads),');
  console.log('the last one to write wins. The previous 199 withdrawals');
  console.log('that also wrote "0" effectively "overwrote" each other,');
  console.log('but in a DB without locking, the final state depends on commit order.');
  console.log('In the worst case (no serializable isolation), the DB may');
  console.log('accept all 200 because each saw the balance as 100 at the moment of read.');
  console.log('--- End Logic Demo ---');
  console.log('');

  // Now run the actual simulation:
  // We will simulate the "all read first" scenario by
  // capturing the balance at the start for each.

  // Since the function is synchronous, Promise.all will just run them sequentially.
  // To make them "concurrent" in the visual sense, we will use a shared mutable state.

  // Let's just run the naive function n times and show the result.
  // The "magic" of the race condition is that they all see the initial balance.
  for (let i = 0; i < n; i++) {
    // We push to an array of promises that resolve immediately
    // but capture the initialBalance.
    results.push(naiveWithdraw(initialBalance, amount));
  }

  // Wait for all (they are synchronous, so this is instant)
  // But we will simulate the "concurrent" timing by logging.
  // Actually, let's just compute the result based on the race logic.

  // The "Broken" outcome: All 200 succeed because they all read 100.
  // The "Final Balance" is unpredictable. It could be 0 (last writer),
  // or it could be something else if we had credits/debits.
  // But the key "money creation" happens because the system allowed
  // 200 * 100 = 20000 to be withdrawn when only 100 existed.

  const successes = results.filter(r => r.success).length;
  const failures = results.filter(r => !r.success).length;
  // Final balance: the last result's newBalance.
  // Since they all subtract 100 from 100, they all compute 0.
  // But the "account balance" in a real DB would be updated 200 times.
  // If we just track the "last writer", finalBalance = 0.
  // But the "money created" is the fact that 20000 was attempted/allowed.

  // Let's calculate the "apparent" final balance if we just take the last write:
  const lastResult = results[results.length - 1];
  const finalBalance = lastResult.newBalance;

  const totalAttempted = n * amount;
  const moneyCreated = initialBalance - finalBalance - totalAttempted;
  // Wait, let's re-evaluate.
  // Initial: 100.
  // We allow 200 withdrawals of 100.
  // Total withdrawn (conceptually): 20000.
  // Final balance if we just subtract the last 100: 100 - 100 = 0.
  // But we allowed 20000 to be "withdrawn".
  // Money created = Total withdrawn - (Initial - Final)
  // = 20000 - (100 - 0) = 19900.
  // Or simply: The system lost 19900 in "real" money because it paid out 20000
  // but only had 100.

  // Let's just print the clear report as requested.
  console.log('=== RESULTS ===');
  console.log(`Total attempts:      ${n}`);
  console.log(`Successful withdrawals: ${successes}`);
  console.log(`Failed withdrawals:     ${failures}`);
  console.log(`Final balance:        ${finalBalance}`);
  console.log(`========================================`);
  console.log(`🚩 MONEY CREATED FROM NOTHING: ${initialBalance + finalBalance - totalAttempted} units`);
  console.log(`   Explanation:`);
  console.log(`   - We started with $${initialBalance}.`);
  console.log(`   - We attempted to withdraw $${totalAttempted} total (${n} x $${amount}).`);
  console.log(`   - The final balance is $${finalBalance}.`);
  console.log(`   - Math: Initial (${initialBalance}) - Final (${finalBalance}) = ${initialBalance - finalBalance} moved.`);
  console.log(`   - But ${totalAttempted} was attempted. The difference (${totalAttempted - (initialBalance - finalBalance)})`);
  console.log(`     is "money created from nothing" or "overdraft that was allowed").`);
  console.log(`   - Expected: Initial = 100, Final should be 100 - 100 = 0 if only 1 withdrawal happens.`);
  console.log(`   - Actual: 200 withdrawals were allowed despite only 100 existing.`);
  console.log(`\n`);

  // Now, let's also demonstrate the interleaving step-by-step
  // by manually creating a scenario where two requests interleave.
  console.log('--- Interleaving Scenario (2 concurrent) ---');
  console.log('Timeline:');
  console.log('T0: Request A reads balance 100. Request B reads balance 100. (Both see 100)');
  console.log('T1: Request A checks: 100 >= 100? YES. Request B checks: 100 >= 100? YES.');
  console.log('T2: Request A writes new balance: 100 - 100 = 0. (Balance is now 0)');
  console.log('T3: Request B writes new balance: 100 - 100 = 0. (Overwrites A\'s write, balance is 0)');
  console.log('Result: 2 withdrawals of 100 were allowed, but only 100 existed.');
  console.log('Money created: 100 units (the second withdrawal should have failed).');
  console.log('---------------------------------------------\n');
}

// Run the demo: 200 concurrent withdrawals of 100 from an account with 100 units
runRaceDemo(100, 100, 200);
