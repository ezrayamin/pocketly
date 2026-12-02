package com.pocketly.shared.data

import app.cash.sqldelight.driver.jdbc.sqlite.JdbcSqliteDriver
import com.pocketly.shared.db.cache.CacheDatabase
import com.pocketly.shared.domain.Category
import com.pocketly.shared.domain.Contact
import com.pocketly.shared.domain.Counterparty
import com.pocketly.shared.domain.CounterpartyKind
import com.pocketly.shared.domain.Money
import com.pocketly.shared.domain.Transaction
import com.pocketly.shared.domain.TransactionStatus
import com.pocketly.shared.domain.TransactionType
import java.util.Properties
import kotlin.test.Test
import kotlin.test.assertEquals

/** FR-TRF-01: one recent entry per person, as of their latest transfer (packages/core-js/__tests__/recentRecipients.test.ts). */
class RecentRecipientsTest {
    private fun sent(id: String, userId: String, name: String, phone: String, at: Long) = Transaction(
        id, "key-$id", TransactionType.TRANSFER_OUT, Category.TRANSFER, Money(1_000),
        Counterparty(CounterpartyKind.USER, userId, name, phone), null, TransactionStatus.SUCCESS, null, at, at,
    )

    @Test
    fun onePersonOnceEvenIfTheirPhoneChanged() {
        val cache = CacheStore(JdbcSqliteDriver(JdbcSqliteDriver.IN_MEMORY, Properties(), CacheDatabase.Schema))
        cache.upsertMany(
            listOf(
                // An older transfer to Andi, from before the directory's numbers changed.
                sent("tx-1", "u-01", "Andi Pratama", "+15550000001", at = 1_000),
                sent("tx-2", "u-02", "Budi Santoso", "+6281298765432", at = 2_000),
                sent("tx-3", "u-01", "Andi Pratama", "+6281234567781", at = 3_000),
            ),
        )
        assertEquals(
            listOf(
                Contact("u-01", "Andi Pratama", "+6281234567781"),
                Contact("u-02", "Budi Santoso", "+6281298765432"),
            ),
            cache.recentRecipients(10),
        )
    }
}
