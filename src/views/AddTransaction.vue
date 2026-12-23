<template>
  <div class="add-page">
    <!-- 顶部栏 -->
    <div class="page-header">
      <span class="back-btn" @click="$router.back()">← 返回</span>
      <span>{{ isEdit ? '编辑记录' : '记一笔' }}</span>
      <span v-if="isEdit" class="delete-btn" @click="confirmDelete = true">删除</span>
    </div>

    <!-- 可滚动内容区 -->
    <div class="scroll-body">

    <!-- 自动生成的收益记录：允许改金额，改完后不会再被自动覆盖 -->
    <div v-if="isEdit && autoSource" class="auto-earn-tip">
      这条收益由「每日收益自动入账」生成。金额与实际到账不一致时直接改，改完后不会再被自动覆盖。
    </div>
    <div v-if="editingRefund" class="auto-earn-tip refund-tip">
      正在编辑退款记录 · 原支出 ¥{{ refundBaseAmountText }}，当前可退余额 ¥{{ refundRemainingText }}
    </div>

    <!-- 类型切换 -->
    <div v-if="!editingRefund" class="type-toggle">
      <div class="item" :class="{ 'active-expense': form.type === 'expense' }" @click="switchType('expense')">支出</div>
      <div class="item" :class="{ 'active-income': form.type === 'income' }" @click="switchType('income')">收入</div>
      <div class="item" :class="{ 'active-transfer': form.type === 'transfer' }" @click="switchType('transfer')">转账</div>
    </div>

    <!-- 金额显示：键盘收起时点一下就能重新展开 -->
    <div class="amount-display" :class="{ invalid: errors.amount }" @click="keypadCollapsed = false">
      <span class="currency">¥</span>
      <span class="value">{{ amountText || '0' }}</span>
      <div v-if="showCalcPreview" class="calc-preview">= {{ draftTotalText }}</div>
      <div v-if="form.type === 'expense' && installmentEnabled" class="installment-hint">
        分期总额，共 {{ form.periods }} 期
      </div>
      <div v-if="errors.amount" class="amount-error">{{ errors.amount }}</div>
    </div>

    <!-- 借出/借入/投资账户的操作：本质是转账，点选后自动固定方向与文案 -->
    <template v-if="specialOps.length && !editingRefund">
      <div class="section-title">
        <span>账户操作</span>
        <span v-if="activeOpDef" class="section-action" @click="clearOp">取消操作</span>
      </div>
      <div class="op-chips">
        <span
          v-for="op in specialOps"
          :key="op.key"
          class="op-chip"
          :class="{ active: opKeyShown === op.key }"
          @click="applyOp(op.key)"
        >{{ op.label }}</span>
      </div>
      <div v-if="activeOpDef" class="op-tip">{{ activeOpDef.hint }}</div>
    </template>

    <!-- 分类选择（转账不需要分类；拆分支出按行选分类） -->
    <template v-if="form.type !== 'transfer'">
      <template v-if="!splitEnabled">
        <div class="section-title">
          <span>选择分类<span class="required">*</span></span>
          <span
            v-if="sortedCategories.length > COMMON_CATEGORY_COUNT"
            class="fold-btn"
            :class="{ folded: showAllCategories }"
            @click="showAllCategories = !showAllCategories"
          ><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 8.6 1.4 4 2.8 2.6 6 5.8 9.2 2.6 10.6 4z" /></svg></span>
        </div>
        <div class="category-grid">
          <div
            v-for="cat in visibleCategories"
            :key="cat.id"
            class="category-item"
            :class="{ selected: form.category_id === cat.id }"
            @click="selectCategory(cat.id)"
          >
            <span class="cat-icon">{{ cat.icon }}</span>
            <span class="cat-name">{{ cat.name }}</span>
          </div>
        </div>
      </template>
      <template v-else>
        <div class="section-title">
          <span>拆分分类与金额<span class="required">*</span></span>
        </div>
        <div class="split-editor">
          <div v-for="(line, idx) in splitLines" :key="line.id" class="split-line">
            <select class="form-input split-cat" v-model.number="line.category_id">
              <option :value="null">选择分类</option>
              <option v-for="cat in filteredCategories" :key="cat.id" :value="cat.id">
                {{ cat.icon }} {{ cat.name }}
              </option>
            </select>
            <input
              class="form-input split-amt"
              type="text"
              inputmode="decimal"
              :value="line.amount"
              placeholder="0.00"
              @input="onSplitAmountInput(line, $event)"
            />
            <span
              v-if="splitLines.length > 2"
              class="split-del"
              @click="removeSplitLine(idx)"
            >×</span>
          </div>
          <div class="split-add-row">
            <span class="split-add" @click="addSplitLine()">+ 添加一行</span>
            <span class="split-total">已分 ¥{{ splitAssignedText }} / 合计 ¥{{ draftTotalText }}</span>
          </div>
          <div v-if="Number(draftTotal) > 0 && Math.abs(splitRemainder) >= 0.005" class="share-warn">
            各行合计还差 {{ splitRemainder > 0 ? '-' : '+' }}¥{{ Math.abs(splitRemainder).toFixed(2) }}
          </div>
        </div>
      </template>
      <div v-if="errors.category" class="field-error">{{ errors.category }}</div>
    </template>

    <!-- 操作模式：先选特殊账户，再选对方的资金账户 -->
    <template v-if="activeOpDef">
      <div class="section-title">
        <span>{{ activeOpDef.accountLabel }}<span class="required">*</span></span>
      </div>
      <div v-if="opSpecialOptions.length" class="account-list">
        <div
          v-for="acc in opSpecialOptions"
          :key="acc.id"
          class="account-chip"
          :class="{ selected: Number(selectedSpecialId) === Number(acc.id) }"
          @click="selectOpSpecial(acc.id)"
        >
          <AppIcon :icon="acc.icon" /> {{ acc.name }}
        </div>
      </div>
      <div v-else class="inline-tip">还没有{{ activeOpDef.accountLabel }}，先到「账户」页添加</div>

      <div class="section-title">
        <span>{{ activeOpDef.counterLabel }}<span class="required">*</span></span>
      </div>
      <div v-if="opCounterOptions.length" class="account-list">
        <div
          v-for="acc in opCounterOptions"
          :key="acc.id"
          class="account-chip"
          :class="{ selected: Number(selectedCounterId) === Number(acc.id) }"
          @click="selectOpCounter(acc.id)"
        >
          <AppIcon :icon="acc.icon" /> {{ acc.name }}
        </div>
      </div>
      <div v-else class="inline-tip">
        {{ activeOpDef.type === 'investment' ? '还需要一个非投资账户' : '还需要一个普通或信用账户' }}
      </div>
      <div v-if="errors.account" class="field-error">{{ errors.account }}</div>
    </template>

    <!-- 普通收支 / 普通转账：沿用原来的账户选择 -->
    <template v-if="!activeOpDef">
      <!-- 账户选择：默认只摆最常用的几个，展开后按账户类型分区块、每块可单独收起 -->
      <div class="section-title">
        <span>{{ form.type === 'transfer' ? '转出账户' : '选择账户' }}<span class="required">*</span></span>
        <span
          v-if="genericFromOptions.length > COMMON_ACCOUNT_COUNT"
          class="fold-btn"
          :class="{ folded: showAllAccounts }"
          @click="showAllAccounts = !showAllAccounts"
        ><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 8.6 1.4 4 2.8 2.6 6 5.8 9.2 2.6 10.6 4z" /></svg></span>
      </div>
      <div v-if="!showAllAccounts" class="account-list">
        <div
          v-for="acc in visibleAccounts"
          :key="acc.id"
          class="account-chip"
          :class="{ selected: form.account_id === acc.id }"
          @click="selectFromAccount(acc.id)"
        >
          <AppIcon :icon="acc.icon" /> {{ acc.name }}
        </div>
      </div>
      <template v-else>
        <div v-for="group in accountGroups" :key="group.key" class="account-group">
          <div class="group-header" @click="toggleGroup(accountCollapsed, group.key)">
            <span class="group-title">
              {{ group.label }}<span class="group-count">{{ group.items.length }}</span>
            </span>
            <span class="group-arrow" :class="{ folded: accountCollapsed[group.key] }">
              <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 8.6 1.4 4 2.8 2.6 6 5.8 9.2 2.6 10.6 4z" /></svg>
            </span>
          </div>
          <div v-show="!accountCollapsed[group.key]" class="account-list">
            <div
              v-for="acc in group.items"
              :key="acc.id"
              class="account-chip"
              :class="{ selected: form.account_id === acc.id }"
              @click="selectFromAccount(acc.id)"
            >
              <AppIcon :icon="acc.icon" /> {{ acc.name }}
            </div>
          </div>
        </div>
      </template>
      <div v-if="genericFromOptions.length === 0" class="inline-tip">
        {{ form.type === 'transfer' ? '没有可用的转出账户：普通转账仅支持普通/信用账户' : '没有可用账户：普通收支仅支持普通/信用账户' }}
      </div>
      <div v-if="errors.account && form.type !== 'transfer'" class="field-error">{{ errors.account }}</div>

      <template v-if="form.type === 'transfer'">
        <div class="section-title">
          <span>转入账户<span class="required">*</span></span>
          <span
            v-if="toAccountOptions.length > COMMON_ACCOUNT_COUNT"
            class="fold-btn"
            :class="{ folded: showAllToAccounts }"
            @click="showAllToAccounts = !showAllToAccounts"
          ><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 8.6 1.4 4 2.8 2.6 6 5.8 9.2 2.6 10.6 4z" /></svg></span>
        </div>
        <div v-if="!showAllToAccounts" class="account-list">
          <div
            v-for="acc in visibleToAccounts"
            :key="acc.id"
            class="account-chip"
            :class="{ selected: form.to_account_id === acc.id }"
            @click="selectToAccount(acc.id)"
          >
            <AppIcon :icon="acc.icon" /> {{ acc.name }}
          </div>
        </div>
        <template v-else>
          <div v-for="group in toAccountGroups" :key="group.key" class="account-group">
            <div class="group-header" @click="toggleGroup(toAccountCollapsed, group.key)">
              <span class="group-title">
                {{ group.label }}<span class="group-count">{{ group.items.length }}</span>
              </span>
              <span class="group-arrow" :class="{ folded: toAccountCollapsed[group.key] }">
                <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 8.6 1.4 4 2.8 2.6 6 5.8 9.2 2.6 10.6 4z" /></svg>
              </span>
            </div>
            <div v-show="!toAccountCollapsed[group.key]" class="account-list">
              <div
                v-for="acc in group.items"
                :key="acc.id"
                class="account-chip"
                :class="{ selected: form.to_account_id === acc.id }"
                @click="selectToAccount(acc.id)"
              >
                <AppIcon :icon="acc.icon" /> {{ acc.name }}
              </div>
            </div>
          </div>
        </template>
        <div v-if="toAccountOptions.length === 0" class="inline-tip">至少需要两个普通/信用账户才能转账</div>
        <div v-if="errors.account" class="field-error">{{ errors.account }}</div>
      </template>
    </template>

    <!-- 投资账户参与转账：份额必须跟着金额一起动，否则市值一分都不会变 -->
    <div v-if="form.type === 'transfer' && (investFromAcc || investToAcc)" class="share-calc">
      <div class="share-title">投资账户换算</div>

      <div v-if="investFromAcc" class="share-row">
        <div class="share-head">
          <span class="share-name">卖出「{{ investFromAcc.name }}」</span>
          <span class="share-price">
            <input
              class="share-price-input"
              type="text"
              inputmode="decimal"
              :value="priceInput.from"
              placeholder="成交价"
              @input="onPriceInput('from', $event)"
            />
            元/{{ shareUnit(investFromAcc) }}
          </span>
        </div>
        <div class="share-fee-row">
          <span>赎回费率</span>
          <span class="share-fee-input-wrap">
            <input
              class="share-fee-input"
              type="text"
              inputmode="decimal"
              :value="feeInput.from"
              placeholder="0"
              @input="onFeeInput('from', $event)"
            />
            %
          </span>
        </div>
        <div class="share-desc">{{ shareOutText }}</div>
        <div v-if="shareOutWarn" class="share-warn">{{ shareOutWarn }}</div>
        <div v-else-if="shareOutRoundTip" class="share-tip">{{ shareOutRoundTip }}</div>
        <div v-if="shareOutFeeText" class="share-tip">{{ shareOutFeeText }}</div>
        <div v-if="shareRealizedText" class="share-tip">{{ shareRealizedText }}</div>
      </div>

      <div v-if="investToAcc" class="share-row">
        <div class="share-head">
          <span class="share-name">买入「{{ investToAcc.name }}」</span>
          <span class="share-price">
            <input
              class="share-price-input"
              type="text"
              inputmode="decimal"
              :value="priceInput.to"
              placeholder="成交价"
              @input="onPriceInput('to', $event)"
            />
            元/{{ shareUnit(investToAcc) }}
          </span>
        </div>
        <div class="share-fee-row">
          <span>申购费率</span>
          <span class="share-fee-input-wrap">
            <input
              class="share-fee-input"
              type="text"
              inputmode="decimal"
              :value="feeInput.to"
              placeholder="0"
              @input="onFeeInput('to', $event)"
            />
            %
          </span>
        </div>
        <div class="share-desc">{{ shareInText }}</div>
      </div>

      <div v-if="isEdit" class="share-warn">{{ editShareLockMessage }}</div>
      <div v-else class="share-tip">份额会在保存时和这笔转账一起更新，转账本身不计入收支。</div>
    </div>

    <!-- 借出/借入还款：本金走转账，利息单独记一笔收支 -->
    <div v-if="repaySplitVisible" class="repay-split">
      <div class="split-title">本息拆分（可选）</div>
      <div class="split-row">
        <label class="form-label">利息</label>
        <input
          class="form-input split-input"
          type="text"
          inputmode="decimal"
          :value="repayInterest"
          placeholder="0.00"
          @input="onInterestInput"
        />
        <span class="split-unit">元</span>
      </div>
      <div class="split-desc">
        本金 ¥{{ repayPrincipalPreview }}，利息 ¥{{ repayInterestPreview }}
        <template v-if="repayInterestValue > 0">
          ；本金走转账，利息单独记一笔{{ repayOp.type === 'borrow' ? '支出' : '收入' }}，计入收支与预算
        </template>
      </div>
      <div v-if="repaySplitError" class="share-warn">{{ repaySplitError }}</div>
    </div>

    <!-- 标签 -->
    <div class="section-title">
      标签
      <span class="section-action" @click="showTagInput = !showTagInput">
        {{ showTagInput ? '收起' : '+ 新建' }}
      </span>
    </div>
    <div v-if="showTagInput" class="tag-create-row">
      <input
        class="form-input tag-input"
        v-model="newTagName"
        placeholder="输入新标签名称"
        @keyup.enter="addTag"
      />
      <button class="btn btn-outline tag-add-btn" @click="addTag">添加</button>
    </div>
    <div class="tag-chips">
      <span
        v-for="tag in tags"
        :key="tag.id"
        class="chip"
        :class="{ 'chip-active': form.tag_ids.includes(tag.id) }"
        @click="toggleTag(tag.id)"
      >{{ tag.name }}</span>
      <span v-if="tags.length === 0 && !showTagInput" class="inline-tip">还没有标签，点右侧新建</span>
    </div>

    <!-- 报销（仅支出，退款记录不参与报销） -->
    <template v-if="form.type === 'expense' && !editingRefund">
      <div class="section-title">报销</div>
      <div class="segmented">
        <div class="seg" :class="{ active: form.reimburse_status === 'none' }" @click="form.reimburse_status = 'none'">不报销</div>
        <div class="seg" :class="{ active: form.reimburse_status === 'pending' }" @click="form.reimburse_status = 'pending'">待报销</div>
        <div class="seg" :class="{ active: form.reimburse_status === 'done' }" @click="form.reimburse_status = 'done'">已报销</div>
      </div>

      <!-- 拆分记账（仅新建支出可选，与分期互斥） -->
      <template v-if="!isEdit">
        <div class="section-title">拆分记账</div>
        <div class="switch-row" @click="toggleSplit">
          <div class="switch-info">
            <div class="switch-title">拆分为多笔支出</div>
            <div class="switch-desc">一笔消费拆成多个分类记账，各行金额合计需等于总额</div>
          </div>
          <div class="switch" :class="{ on: splitEnabled }"><span></span></div>
        </div>
      </template>

      <!-- 分期（仅新建时可选） -->
      <template v-if="!isEdit">
        <div class="section-title">分期记账</div>
        <div class="switch-row" @click="toggleInstallment">
          <div class="switch-info">
            <div class="switch-title">拆分为多期</div>
            <div class="switch-desc">按总额自动生成每期账单，可逐笔修改</div>
          </div>
          <div class="switch" :class="{ on: installmentEnabled }"><span></span></div>
        </div>
        <div v-if="installmentEnabled" class="installment-config">
          <label class="form-label">期数</label>
          <input
            class="form-input"
            type="text"
            inputmode="numeric"
            :value="form.periods"
            placeholder="2"
            @input="onPeriodsInput"
          />
          <div class="inline-tip">每期约 ¥{{ perPeriodAmount }}，首期日期为下方所选日期</div>
        </div>
      </template>
      <div v-else-if="form.installment_id" class="inline-tip">该记录属于一个分期计划</div>
    </template>

    <!-- 原支出的退款管理：可多次部分退款，累计不超过原金额 -->
    <template v-if="form.type === 'expense' && isEdit && !editingRefund && canRefundOriginal">
      <div class="section-title">
        <span>退款</span>
        <span v-if="refundRemaining > 0.005" class="section-action" @click="openRefundModal">登记退款</span>
      </div>
      <div class="refund-card">
        <div class="refund-head">
          <span>已退款 ¥{{ refundedAmountText }}</span>
          <span :class="refundRemaining > 0.005 ? 'refund-remain' : 'refund-done'">
            {{ refundRemaining > 0.005 ? `可退余额 ¥${refundRemainingText}` : '已全额退款' }}
          </span>
        </div>
        <div v-if="refundRecords.length" class="refund-list">
          <div
            v-for="rec in refundRecords"
            :key="rec.id"
            class="refund-item"
            @click="$router.push(`/edit/${rec.id}`)"
          >
            <span class="refund-item-main">
              {{ String(rec.date || '').split(' ')[0] }} · {{ rec.note || '退款' }}
            </span>
            <span class="refund-item-amt">+¥{{ Math.abs(Number(rec.amount) || 0).toFixed(2) }}</span>
          </div>
        </div>
        <button v-if="refundRemaining > 0.005" class="btn btn-outline refund-btn" @click="openRefundModal">
          登记退款（最多 ¥{{ refundRemainingText }}）
        </button>
        <div v-else class="inline-tip">这笔支出已全部退回，退款会自动冲减报表支出、预算已用和账户余额。</div>
      </div>
    </template>

    <!-- 商家 -->
    <div class="form-group">
      <label class="form-label">商家 / 店铺</label>
      <input class="form-input" v-model="form.merchant" placeholder="如：全家便利店（可选）" @blur="applyMerchantDefaults" />
    </div>

    <!-- 备注和日期 -->
    <div class="form-group">
      <label class="form-label">备注</label>
      <input class="form-input" v-model="form.note" placeholder="添加备注（可选）" />
    </div>
    <div class="form-group">
      <label class="form-label">日期</label>
      <input class="form-input" type="date" v-model="form.date" />
    </div>
    </div>

    <!-- 底部固定键盘 -->
    <div class="keypad-area">
    <!-- 键盘收起条：挑分类、挑账户时把纵向空间让出来，保存按钮始终可见 -->
    <div v-if="!savedMode" class="keypad-toggle" @click="keypadCollapsed = !keypadCollapsed">
      <span class="keypad-toggle-icon" :class="{ folded: keypadCollapsed }">
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 8.6 1.4 4 2.8 2.6 6 5.8 9.2 2.6 10.6 4z" /></svg>
      </span>
    </div>
    <!-- 数字键盘 -->
    <div v-show="!keypadCollapsed && !savedMode" class="numpad">
      <div class="numpad-row">
        <button v-for="n in ['1','2','3']" :key="n" class="num-key" @click="inputNum(n)">{{ n }}</button>
      </div>
      <div class="numpad-row">
        <button v-for="n in ['4','5','6']" :key="n" class="num-key" @click="inputNum(n)">{{ n }}</button>
      </div>
      <div class="numpad-row">
        <button v-for="n in ['7','8','9']" :key="n" class="num-key" @click="inputNum(n)">{{ n }}</button>
      </div>
      <div class="numpad-row">
        <button class="num-key" @click="inputNum('.')">.</button>
        <button class="num-key" @click="inputNum('0')">0</button>
        <button class="num-key op-key" @click="inputOp('+')">+</button>
        <button class="num-key op-key" @click="inputOp('-')">−</button>
        <button class="num-key backspace" @click="backspace">⌫</button>
      </div>
    </div>

    <!-- 保存后：先让用户选「再记一笔」还是收工，键盘收起也就不会手一抖重复入账 -->
    <div v-if="savedMode" class="saved-panel">
      <div class="saved-hint">{{ savedTip }}</div>
      <div class="saved-actions">
        <button class="btn btn-outline" @click="finishSave">完成</button>
        <button v-if="!isEdit" class="btn btn-primary" @click="saveAnother">再记一笔</button>
      </div>
    </div>

    <!-- 保存按钮 -->
    <button v-else class="btn btn-primary save-btn" @click="save">
      {{ isEdit ? '保存修改' : '保存' }}
    </button>
    </div>

    <!-- 删除确认 -->
    <div v-if="confirmDelete" class="confirm-dialog" @click.self="confirmDelete = false">
      <div class="confirm-box">
        <div class="msg">{{ deleteConfirmText }}</div>
        <div class="actions">
          <button class="btn btn-outline" @click="confirmDelete = false">取消</button>
          <button class="btn btn-danger" @click="doDelete">删除</button>
        </div>
      </div>
    </div>

    <!-- 登记退款 -->
    <div v-if="showRefundModal" class="modal-overlay" @click.self="showRefundModal = false">
      <div class="modal-content refund-modal">
        <div class="modal-title">登记退款</div>
        <div class="modal-body">
          <div class="form-group">
            <label class="form-label">退款金额（最多可退 ¥{{ refundRemainingText }}）</label>
            <input
              class="form-input"
              type="text"
              inputmode="decimal"
              :value="refundForm.amount"
              placeholder="0.00"
              @input="onRefundAmountInput"
            />
          </div>
          <div class="form-group">
            <label class="form-label">退回账户</label>
            <select class="form-input" v-model.number="refundForm.account_id">
              <option v-for="acc in refundAccountOptions" :key="acc.id" :value="acc.id">
                {{ acc.name }}
              </option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">退款日期</label>
            <input class="form-input" type="date" v-model="refundForm.date" />
          </div>
          <div class="form-group">
            <label class="form-label">备注（选填）</label>
            <input class="form-input" v-model="refundForm.note" placeholder="如：部分退差价" />
          </div>
          <div class="inline-tip">退款会保存为负数支出：冲减本笔支出、计入原分类、回补到账账户余额；不会计入收入。</div>
        </div>
        <div class="modal-actions">
          <button class="btn btn-outline" @click="showRefundModal = false">取消</button>
          <button class="btn btn-primary" :disabled="refundSubmitting" @click="submitRefund">确认退款</button>
        </div>
      </div>
    </div>

    <!-- 预算提醒 -->
    <div v-if="budgetWarn" class="confirm-dialog" @click.self="budgetWarn = null">
      <div class="confirm-box">
        <div class="msg">
          <div class="warn-title">这笔记完，预算就要紧了</div>
          <div v-for="line in budgetWarn.lines" :key="line" class="warn-line">{{ line }}</div>
        </div>
        <div class="actions">
          <button class="btn btn-outline" @click="budgetWarn = null">再想想</button>
          <button class="btn btn-primary" @click="confirmSave">仍然保存</button>
        </div>
      </div>
    </div>

    <!-- Toast -->
    <div v-if="toastMsg" class="toast">{{ toastMsg }}</div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, reactive, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  getCategories, getAccounts, getTags, createTag, createCategory, getUsageStats, getBudgets, getTransactions,
  createTransaction, createTransferWithShares, createSplitTransactions, updateTransaction, deleteTransaction, getTransactionById,
  createInstallment, getAccountTypes, createRefund, TX
} from '../db'
import { budgetProgress, budgetCategoryIds } from '../utils/finance'
import { typeGroupKey } from '../utils/accountTypes'
import { valueAccounts } from '../utils/accountValuation'
import {
  isInvestmentAccount, resolveTransferPrice, shareUnit, planTransferShares,
  transferSharePatches, describeTransferShare, describeTransferBuy, describeTransferNote
} from '../utils/investmentTransfer'
import { ACCOUNT_OPS, getAccountOp, inferOpKeyByAccounts } from '../utils/accountOperations'
import AppIcon from '../components/AppIcon.vue'

const router = useRouter()
const route = useRoute()
const props = defineProps({ id: [String, Number] })

const isEdit = computed(() => !!props.id)
const categories = ref([])
const accounts = ref([])
// 自定义账户类型：只用于账户分组展示
const accountTypes = ref([])
const tags = ref([])
const amountStr = ref('')
const confirmDelete = ref(false)
const toastMsg = ref('')
const showTagInput = ref(false)
const newTagName = ref('')
const installmentEnabled = ref(false)
// 编辑的是自动生成的收益账单时置位，用于顶部提示
const autoSource = ref('')
// 当前选中的账户操作（借出/收回/借入/还款/买入/卖出），空串表示普通记账
const selectedOp = ref('')
// 拆分记账：一笔支出拆成多行分类与金额
const splitEnabled = ref(false)
const splitLines = ref([])
let splitLineSeq = 0
// 最近支出流水，用于按商家历史自动带出分类和账户
const merchantHistory = ref([])
// 借出/借入还款时可选填利息，本金走转账、利息单独记收支
const repayInterest = ref('')
// 编辑已有的投资转账时锁定金额与账户：持仓只能通过删除冲正后重记
const editShareLocked = ref(false)
const editShareEffectPresent = ref(false)
const originalTransfer = ref(null)
// 退款：编辑原支出时可多次登记部分/全额退款；编辑退款记录时只允许改金额/账户/备注
const editingRefund = ref(false)
const refundOriginalId = ref(null)
const refundBaseAmount = ref(0)
const refundRecords = ref([])
const showRefundModal = ref(false)
const refundSubmitting = ref(false)
const refundForm = reactive({
  amount: '',
  account_id: null,
  date: new Date().toISOString().split('T')[0],
  note: ''
})

// 分类 / 账户：默认只摆最常用的几个，点「全部」才铺开
const COMMON_CATEGORY_COUNT = 8
const COMMON_ACCOUNT_COUNT = 6
const ACCOUNT_TYPE_ORDER = ['cash', 'credit', 'borrow', 'lend', 'investment']
const ACCOUNT_TYPE_LABELS = { cash: '普通账户', credit: '信用账户', borrow: '借入账户', lend: '借出账户', investment: '投资账户' }

// 历史使用次数，key 是分类/账户 id
const usage = reactive({ categories: {}, accounts: {} })
const showAllCategories = ref(false)
const showAllAccounts = ref(false)
const showAllToAccounts = ref(false)
// 展开态下每个账户类型区块各自的折叠状态
const accountCollapsed = reactive({})
const toAccountCollapsed = reactive({})
// 数字键盘折叠状态：挑分类和账户时把纵向空间让出来
const keypadCollapsed = ref(false)
// 必填校验的字段级提示
const errors = reactive({ amount: '', category: '', account: '' })

// 金额算式：expr 是已经确认的前缀（末尾一定是 + 或 -），amountStr 是正在输入的那段数字
const expr = ref('')
// 保存成功后进入「收工态」：键盘收起、按钮换成「再记一笔 / 完成」，避免重复入账
const savedMode = ref(false)
const savedTip = ref('')
const saving = ref(false)
// 预算跨阈值提醒
const budgetWarn = ref(null)

const form = reactive({
  type: 'expense',
  amount: 0,
  category_id: null,
  account_id: null,
  to_account_id: null,
  merchant: '',
  note: '',
  date: new Date().toISOString().split('T')[0],
  reimburse_status: 'none',
  tag_ids: [],
  installment_id: null,
  periods: 2
})

const filteredCategories = computed(() =>
  categories.value.filter(c => c.type === form.type)
)

// ========== 常用排序（用得多 → 用户设定顺序 → id）==========
function sortByUsage(list, counts) {
  return [...list].sort((a, b) =>
    (Number(counts[b.id]) || 0) - (Number(counts[a.id]) || 0) ||
    (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0) ||
    Number(a.id) - Number(b.id)
  )
}

// 折叠态下若当前选中项没挤进常用，也要补上去：
// 否则编辑老记录时用户看不到自己选的是哪个分类/账户
function topWithSelected(sorted, limit, selectedId) {
  const top = sorted.slice(0, limit)
  if (selectedId == null) return top
  const selected = sorted.find(item => Number(item.id) === Number(selectedId))
  if (selected && !top.some(item => Number(item.id) === Number(selected.id))) top.push(selected)
  return top
}

const sortedCategories = computed(() => sortByUsage(filteredCategories.value, usage.categories))
const visibleCategories = computed(() => showAllCategories.value
  ? sortedCategories.value
  : topWithSelected(sortedCategories.value, COMMON_CATEGORY_COUNT, form.category_id))

const sortedAccounts = computed(() => sortByUsage(accounts.value, usage.accounts))
const SPECIAL_ACCOUNT_TYPES = new Set(ACCOUNT_OPS.map(op => op.type))
function isSpecialAccount(acc) {
  return !!acc && SPECIAL_ACCOUNT_TYPES.has(acc.type)
}
// 普通收支只允许普通/信用账户；普通转账只在非特殊账户之间进行，
// 借出/借入/投资账户必须走上方的账户操作，避免同一笔钱出现两套口径
const genericFromOptions = computed(() => sortedAccounts.value.filter(a => {
  if (form.type === TX.TRANSFER) return !isSpecialAccount(a)
  return a.type === 'cash' || a.type === 'credit'
}))
const visibleAccounts = computed(() => showAllAccounts.value
  ? genericFromOptions.value
  : topWithSelected(genericFromOptions.value, COMMON_ACCOUNT_COUNT, form.account_id))

// 转入账户要排除已选中的转出账户，避免自己转给自己
const toAccountOptions = computed(() =>
  sortedAccounts.value.filter(a =>
    !isSpecialAccount(a) && Number(a.id) !== Number(form.account_id)
  )
)
const visibleToAccounts = computed(() => showAllToAccounts.value
  ? toAccountOptions.value
  : topWithSelected(toAccountOptions.value, COMMON_ACCOUNT_COUNT, form.to_account_id))

// 展开态按账户类型分区块，同类型的摆在一起
// 自定义类型各自成组，未指定类型的按内置口径成组
function groupAccounts(list) {
  const valid = new Set(accountTypes.value.map(t => Number(t.id)))
  const groups = []
  for (const kind of ACCOUNT_TYPE_ORDER) {
    const plain = list.filter(a => typeGroupKey(a, valid) === `kind-${kind}`)
    if (plain.length) {
      groups.push({ key: `kind-${kind}`, label: ACCOUNT_TYPE_LABELS[kind], items: plain })
    }
    for (const t of accountTypes.value.filter(x => x.kind === kind)) {
      const items = list.filter(a => typeGroupKey(a, valid) === `ct-${t.id}`)
      if (items.length) {
        groups.push({ key: `ct-${t.id}`, label: `${t.icon || ''} ${t.name}`.trim(), items })
      }
    }
  }
  return groups
}
const accountGroups = computed(() => groupAccounts(genericFromOptions.value))
const toAccountGroups = computed(() => groupAccounts(toAccountOptions.value))

function toggleGroup(map, key) {
  map[key] = !map[key]
}

// ========== 转账涉及投资账户时的份额联动 ==========
// 投资账户的钱是「份额 × 行情价」：只记一笔转账的话市值一分都不会变，
// 所以这里先按金额和成交价实时算出份额，保存时和流水一起落库
const transferFromAcc = computed(() =>
  accounts.value.find(a => Number(a.id) === Number(form.account_id)) || null)
const transferToAcc = computed(() =>
  accounts.value.find(a => Number(a.id) === Number(form.to_account_id)) || null)
const investFromAcc = computed(() => (isInvestmentAccount(transferFromAcc.value) ? transferFromAcc.value : null))
const investToAcc = computed(() => (isInvestmentAccount(transferToAcc.value) ? transferToAcc.value : null))

// ========== 借出 / 借入 / 投资账户的操作模式 ==========
// 操作模式只是帮用户选对转账方向和文案，保存时仍是一笔普通转账
const activeOpDef = computed(() => (
  form.type === TX.TRANSFER && selectedOp.value ? getAccountOp(selectedOp.value) : null
))
const specialOps = computed(() => {
  const types = new Set(accounts.value.map(a => a.type))
  return ACCOUNT_OPS.filter(op => types.has(op.type))
})
// 普通转账里也按当前账户方向高亮对应的操作
const opKeyShown = computed(() => {
  if (selectedOp.value) return selectedOp.value
  if (form.type !== TX.TRANSFER) return ''
  return inferOpKeyByAccounts(transferFromAcc.value, transferToAcc.value)
})
const opSpecialOptions = computed(() => {
  const op = activeOpDef.value
  if (!op) return []
  return sortedAccounts.value.filter(a => a.type === op.type)
})
const selectedSpecialId = computed(() => {
  const op = activeOpDef.value
  if (!op) return null
  return op.direction === 'from' ? form.account_id : form.to_account_id
})
const selectedCounterId = computed(() => {
  const op = activeOpDef.value
  if (!op) return null
  return op.direction === 'from' ? form.to_account_id : form.account_id
})
// 对方账户：投资操作排除另一个投资账户（基金转换拆成卖出+买入两步）；
// 借出/借入的钱只从普通或信用账户进出，避免与其他投资/借贷账户绕在一起
const opCounterOptions = computed(() => {
  const op = activeOpDef.value
  if (!op) return []
  const specialId = Number(selectedSpecialId.value || 0)
  return sortedAccounts.value.filter(a => {
    if (Number(a.id) === specialId) return false
    if (op.type === 'investment') return a.type !== 'investment'
    return a.type === 'cash' || a.type === 'credit'
  })
})

// 只有借出收回、借入还款才有本息拆分
const repayOp = computed(() => {
  if (isEdit.value) return null
  const op = activeOpDef.value
  return op && (op.key === 'lend_repay' || op.key === 'borrow_repay') ? op : null
})
// 对手账户是投资账户时，还款已经带份额折算，不再叠本息拆分，避免同一笔钱既卖份额又记利息账实不符
const repaySplitVisible = computed(() => !!repayOp.value && !investFromAcc.value && !investToAcc.value)
const repayInterestValue = computed(() => {
  if (!repaySplitVisible.value) return 0
  const n = Number(repayInterest.value)
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0
})
const repayPrincipalValue = computed(() => {
  const total = Number(draftTotal.value) || 0
  if (!repayOp.value || !repayInterestValue.value) return total
  return Math.round((total - repayInterestValue.value) * 100) / 100
})
const repayPrincipalPreview = computed(() => Math.max(repayPrincipalValue.value, 0).toFixed(2))
const repayInterestPreview = computed(() => repayInterestValue.value.toFixed(2))
const repaySplitError = computed(() => {
  if (!repayOp.value || !repayInterest.value) return ''
  const total = Number(draftTotal.value) || 0
  const interest = repayInterestValue.value
  if (interest < 0) return '利息不能为负数'
  if (total > 0 && interest >= total) return '利息必须小于还款总额，本金要大于 0'
  if (total > 0 && repayPrincipalValue.value <= 0) return '本金要大于 0，请把利息改小'
  return ''
})

const splitAssigned = computed(() => Math.round(splitLines.value.reduce(
  (sum, line) => sum + (Number(line.amount) || 0), 0
) * 100) / 100)
const splitAssignedText = computed(() => splitAssigned.value.toFixed(2))
const splitRemainder = computed(() => Math.round(
  ((Number(draftTotal.value) || 0) - splitAssigned.value) * 100
) / 100)

// ========== 退款汇总 ==========
const canRefundOriginal = computed(() => isEdit.value && !editingRefund.value &&
  form.type === TX.EXPENSE && !autoSource.value && Number(refundBaseAmount.value) > 0)
const refundedAmount = computed(() => round2(refundRecords.value.reduce(
  (sum, rec) => sum + Math.abs(Number(rec.amount) || 0), 0)))
const refundRemaining = computed(() => Math.max(round2(refundBaseAmount.value - refundedAmount.value), 0))
const refundedAmountText = computed(() => refundedAmount.value.toFixed(2))
const refundRemainingText = computed(() => refundRemaining.value.toFixed(2))
const refundBaseAmountText = computed(() => (Number(refundBaseAmount.value) || 0).toFixed(2))
const refundAccountOptions = computed(() =>
  sortedAccounts.value.filter(a => a.type === 'cash' || a.type === 'credit'))

function openRefundModal() {
  if (editingRefund.value) return
  if (!(refundRemaining.value > 0.005)) {
    showToast('这笔支出已全部退款')
    return
  }
  refundForm.amount = refundRemaining.value.toFixed(2)
  const origAcc = accounts.value.find(a => Number(a.id) === Number(form.account_id))
  refundForm.account_id = origAcc && ['cash', 'credit'].includes(origAcc.type)
    ? Number(origAcc.id)
    : (refundAccountOptions.value[0]?.id ?? null)
  refundForm.date = new Date().toISOString().split('T')[0]
  refundForm.note = ''
  showRefundModal.value = true
}

function onRefundAmountInput(event) {
  let v = String(event.target.value || '').replace(/[^\d.]/g, '')
  const dot = v.indexOf('.')
  if (dot >= 0) v = v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, '').slice(0, 2)
  if (event.target.value !== v) event.target.value = v
  refundForm.amount = v
}

async function submitRefund() {
  if (refundSubmitting.value) return
  const amt = round2(Number(refundForm.amount) || 0)
  if (!(amt > 0)) return showToast('请输入退款金额')
  if (amt > refundRemaining.value + 0.005) return showToast(`退款金额不能超过可退余额 ¥${refundRemainingText.value}`)
  if (!refundForm.account_id) return showToast('请选择退回账户')
  if (!refundForm.date) return showToast('请选择退款日期')
  refundSubmitting.value = true
  try {
    await createRefund({
      original_id: Number(props.id),
      amount: amt,
      account_id: refundForm.account_id,
      date: refundForm.date,
      note: refundForm.note
    })
    showRefundModal.value = false
    refundRecords.value = await getTransactions({ refundOf: Number(props.id) })
    refreshUsage()
    showToast(`已登记退款 ¥${amt.toFixed(2)}，账户余额已回补`)
  } catch (e) {
    showToast('退款失败: ' + e.message)
  } finally {
    refundSubmitting.value = false
  }
}

function onInterestInput(event) {
  let v = String(event.target.value || '').replace(/[^\d.]/g, '')
  const dot = v.indexOf('.')
  if (dot >= 0) v = v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, '').slice(0, 2)
  if (event.target.value !== v) event.target.value = v
  repayInterest.value = v
  errors.amount = ''
}

watch(repaySplitVisible, visible => {
  if (!visible) repayInterest.value = ''
})

function applyOp(opKey) {
  const op = getAccountOp(opKey)
  if (!op) return
  if (op.key !== 'lend_repay' && op.key !== 'borrow_repay') repayInterest.value = ''
  if (form.type !== TX.TRANSFER) switchType(TX.TRANSFER)
  const fromAcc = accounts.value.find(a => Number(a.id) === Number(form.account_id)) || null
  const toAcc = accounts.value.find(a => Number(a.id) === Number(form.to_account_id)) || null
  let special = null
  let counter = null
  for (const acc of [fromAcc, toAcc]) {
    if (!acc) continue
    if (acc.type === op.type && !special) special = acc
    else if (acc.type !== op.type && !counter && !ACCOUNT_OPS.some(x => x.type === acc.type)) counter = acc
  }
  if (!special) {
    const sameType = accounts.value.filter(a => a.type === op.type)
    if (sameType.length === 1) special = sameType[0]
  }
  const specialId = special ? Number(special.id) : null
  let counterId = counter ? Number(counter.id) : null
  if (counterId && counterId === specialId) counterId = null
  selectedOp.value = op.key
  if (op.direction === 'from') {
    form.account_id = specialId
    form.to_account_id = counterId
  } else {
    form.account_id = counterId
    form.to_account_id = specialId
  }
  errors.account = ''
}

function clearOp() {
  selectedOp.value = ''
  repayInterest.value = ''
  errors.account = ''
}

function selectOpSpecial(id) {
  const op = activeOpDef.value
  if (!op) return
  const aid = Number(id)
  if (op.direction === 'from') {
    form.account_id = aid
    if (Number(form.to_account_id) === aid) form.to_account_id = null
  } else {
    form.to_account_id = aid
    if (Number(form.account_id) === aid) form.account_id = null
  }
  errors.account = ''
}

function selectOpCounter(id) {
  const op = activeOpDef.value
  if (!op) return
  const aid = Number(id)
  if (!opCounterOptions.value.some(a => Number(a.id) === aid)) return
  if (op.direction === 'from') form.to_account_id = aid
  else form.account_id = aid
  errors.account = ''
}

// 编辑 / 复制 / 账户明细预设进入时，按已选账户回显操作
function syncOpFromAccounts() {
  if (form.type !== TX.TRANSFER) {
    selectedOp.value = ''
    return
  }
  const from = accounts.value.find(a => Number(a.id) === Number(form.account_id)) || null
  const to = accounts.value.find(a => Number(a.id) === Number(form.to_account_id)) || null
  selectedOp.value = inferOpKeyByAccounts(from, to)
}

// 成交单价：默认带出行情价（取不到退成本价），用户可以改
const priceInput = reactive({ from: '', to: '' })
// 手续费率（%）：卖出是赎回费，买入是申购费
const feeInput = reactive({ from: '', to: '' })
// 上一次自动填入的值与对应账户：手动改过的值只属于当前账户，换账户要重新带入行情
const autoPrice = { from: { id: null, value: '' }, to: { id: null, value: '' } }

function syncAutoPrice(side, acc) {
  const id = acc ? Number(acc.id) : null
  const auto = isInvestmentAccount(acc) ? String(resolveTransferPrice(acc, '') || '') : ''
  const prev = autoPrice[side]
  const switched = Number(prev.id) !== Number(id)
  if (switched) feeInput[side] = ''
  if (!priceInput[side] || switched || priceInput[side] === prev.value) priceInput[side] = auto
  autoPrice[side] = { id, value: auto }
}

watch([transferFromAcc, () => form.type], ([acc]) => syncAutoPrice('from', acc))
watch([transferToAcc, () => form.type], ([acc]) => syncAutoPrice('to', acc))

function onPriceInput(side, event) {
  let v = String(event.target.value || '').replace(/[^\d.]/g, '')
  const dot = v.indexOf('.')
  if (dot >= 0) v = v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, '').slice(0, 4)
  priceInput[side] = v
}

function onFeeInput(side, event) {
  let v = String(event.target.value || '').replace(/[^\d.]/g, '')
  const dot = v.indexOf('.')
  if (dot >= 0) v = v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, '').slice(0, 2)
  if (event.target.value !== v) event.target.value = v
  feeInput[side] = v
}

const investPlan = computed(() => {
  if (form.type !== TX.TRANSFER) return null
  return planTransferShares({
    fromAcc: transferFromAcc.value,
    toAcc: transferToAcc.value,
    amount: draftTotal.value,
    fromPrice: priceInput.from,
    toPrice: priceInput.to,
    fromFeeRate: feeInput.from,
    toFeeRate: feeInput.to
  })
})

// 投资卖出按成交份额折算后的金额落库；其余情况就是输入的金额
const effectiveAmount = computed(() => {
  if (form.type !== TX.TRANSFER || isEdit.value) return draftTotal.value
  const plan = investPlan.value
  return plan && plan.amount > 0 ? plan.amount : draftTotal.value
})

const shareOutText = computed(() => {
  if (!investFromAcc.value) return ''
  const side = investPlan.value?.out
  if (side && !(side.shares > 0)) return '金额太小，折算不出卖出份额，请调大金额'
  if (side) return describeTransferShare(side)
  if (!resolveTransferPrice(investFromAcc.value, priceInput.from)) return '没取到行情价，填一个成交价就能自动算份额'
  if (!(Number(investFromAcc.value.shares) > 0)) return '这个账户还没填持有份额，无法卖出，请先到账户页补持仓'
  return '输入金额后自动算出要卖多少份'
})

// 金额比持仓市值还大时，份额会被夹到全部持仓，要告诉用户只能卖出这么多
const shareOutWarn = computed(() => {
  const side = investPlan.value?.out
  if (!side || !side.clearOut) return ''
  const amount = Number(draftTotal.value) || 0
  if (amount <= side.value + 0.005) return ''
  return `金额超过了持仓市值 ¥${side.value.toFixed(2)}，只能卖出这么多`
})

// 份额按品种精度取整后，实际成交金额可能和输入金额差几分钱：提前说明，避免保存后觉得对不上
const shareOutRoundTip = computed(() => {
  const side = investPlan.value?.out
  if (!side || !(side.shares > 0)) return ''
  const typed = Math.abs(Number(draftTotal.value) || 0)
  if (typed > side.value + 0.005) return ''
  const actual = Number(side.gross ?? side.proceeds) || 0
  if (Math.abs(actual - typed) < 0.005) return ''
  return `按份额精度折算，实际成交金额为 ¥${actual.toFixed(2)}`
})

const shareOutFeeText = computed(() => {
  const side = investPlan.value?.out
  if (!side || !(side.shares > 0) || !(Number(side.fee) > 0)) return ''
  return `赎回费 ¥${Number(side.fee).toFixed(2)}（${side.feeRate}%），成交 ¥${Number(side.gross).toFixed(2)}，实际到账 ¥${Number(side.proceeds).toFixed(2)}`
})

const shareInText = computed(() => {
  if (!investToAcc.value) return ''
  const side = investPlan.value?.in
  if (side && !(side.shares > 0)) return '金额太小，折算不出买入份额，请调大金额'
  if (side) {
    const fee = Number(side.fee) > 0
      ? `，申购费 ¥${Number(side.fee).toFixed(2)}，净申购 ¥${Number(side.netAmount || 0).toFixed(2)}`
      : ''
    return `${describeTransferBuy(side)}${fee}，新成本价 ${Number(side.newCost).toFixed(4)}`
  }
  if (!resolveTransferPrice(investToAcc.value, priceInput.to)) return '没取到净值/金价，填一个成交价就能自动算份额'
  return '输入金额后自动算出能买多少份'
})

// 平均成本法下的已实现盈亏：卖出时给用户看一眼，没填成本价就不估
const shareRealizedText = computed(() => {
  const side = investPlan.value?.out
  if (!side || !(side.shares > 0) || !(Number(side.cost) > 0)) return ''
  if (side.realized === null || side.realized === undefined) return ''
  const v = Number(side.realized) || 0
  if (Math.abs(v) < 0.005) return `按成本价 ${side.cost} 估算，已实现盈亏约持平`
  return `按成本价 ${side.cost} 估算，已实现${v > 0 ? '盈利' : '亏损'} ¥${Math.abs(v).toFixed(2)}`
})

const editShareLockMessage = computed(() => editShareEffectPresent.value
  ? '这条投资转账已联动持仓，金额和账户不能直接修改；请删除后重新记一笔（删除会自动恢复持仓）。'
  : '这条旧转账涉及投资账户但没有持仓变更记录，金额和账户不能直接修改；如需调整请先到账户页核对持仓。')
const deleteConfirmText = computed(() => editingRefund.value
  ? '确定删除这条退款记录吗？删除后原支出金额与账户余额会恢复。'
  : (editShareEffectPresent.value
    ? '确定删除这条记录吗？删除后会同时恢复这笔转账改过的投资持仓。'
    : (editShareLocked.value
      ? '确定删除这条记录吗？这条旧转账没有持仓变更记录，删除后请到账户页核对份额。'
      : '确定删除这条记录吗？')))

// 编辑已有的转账不回头改份额：改动会牵连已经发生过的持仓，交给用户自己去账户页处理
const sharePatches = computed(() => {
  if (isEdit.value || !investPlan.value) return []
  return transferSharePatches(investPlan.value, effectiveAmount.value)
})

const perPeriodAmount = computed(() => {
  const periods = Math.max(2, Number(form.periods) || 2)
  return ((Number(form.amount) || 0) / periods).toFixed(2)
})

// ========== 金额算式（12+8 这种凑单直接算） ==========
const amountText = computed(() => `${expr.value}${amountStr.value}`)
const draftTotal = computed(() => evaluateExpression(amountText.value))
// 只有出现运算符时才显示实时结果，单纯输数字不额外占一行
const showCalcPreview = computed(() => /[+\-]/.test(expr.value) && !!amountStr.value)
const draftTotalText = computed(() => (draftTotal.value || 0).toFixed(2))

// 从左到右依次加减，不支持乘除与括号：记账场景只要凑单相加、优惠扣减
function evaluateExpression(text) {
  const src = String(text || '').replace(/\s/g, '')
  if (!src) return 0
  const tokens = src.match(/\d*\.?\d+|[+\-]/g) || []
  let total = 0
  let sign = 1
  let hasNumber = false
  for (const token of tokens) {
    if (token === '+' || token === '-') {
      sign = token === '-' ? -1 : 1
      continue
    }
    total += sign * (parseFloat(token) || 0)
    hasNumber = true
  }
  return hasNumber ? Math.round(total * 100) / 100 : 0
}

// 输入一变就把结果同步到 form.amount，保存和分期计算都只认这一个值
watch([expr, amountStr], () => {
  form.amount = draftTotal.value
})

const MAX_INT_DIGITS = 8
const MAX_DEC_DIGITS = 2

function switchType(type) {
  if (form.type === type) return
  if (isEdit.value && refundRecords.value.length && type !== TX.EXPENSE) {
    showToast('这笔支出已有退款记录，不能改类型')
    return
  }
  form.type = type
  selectedOp.value = ''
  repayInterest.value = ''
  if (type !== TX.EXPENSE) {
    splitEnabled.value = false
    splitLines.value = []
  }
  // 切换类型后分类词表整体换了，旧的选中项和报错都不再成立
  errors.category = ''
  errors.account = ''
  if (type === TX.TRANSFER) {
    form.category_id = null
    form.reimburse_status = 'none'
    installmentEnabled.value = false
  } else {
    form.to_account_id = null
    // 原来选中的分类属于旧类型（支出分类留在收入单上），留着会被当成合法值存进去
    const picked = categories.value.find(c => Number(c.id) === Number(form.category_id))
    if (picked && picked.type !== type) form.category_id = null
  }
}

function selectCategory(id) {
  form.category_id = id
  errors.category = ''
}

// 转出账户变化时，若与原转入账户冲突则清空转入
function selectFromAccount(id) {
  form.account_id = id
  if (Number(form.to_account_id) === Number(id)) form.to_account_id = null
  errors.account = ''
}

function selectToAccount(id) {
  form.to_account_id = id
  errors.account = ''
}

function inputNum(n) {
  let s = amountStr.value
  if (n === '.') {
    if (s.includes('.')) return
    if (!s) s = '0'
    s += '.'
  } else {
    // 避免出现 01 / 00 这类前导零
    s = s === '0' ? n : s + n
  }
  const [intPart, decPart = ''] = s.split('.')
  // 超限时给出明确提示，避免看起来像"点了没反应"
  if (intPart.length > MAX_INT_DIGITS) {
    showToast(`金额最多 ${MAX_INT_DIGITS} 位整数`)
    return
  }
  if (decPart.length > MAX_DEC_DIGITS) {
    showToast(`最多 ${MAX_DEC_DIGITS} 位小数`)
    return
  }
  amountStr.value = s
  if (draftTotal.value > 0) errors.amount = ''
}

// 运算符：把当前这段数字确认进前缀，后面接着输下一段
function inputOp(op) {
  if (!amountStr.value) {
    if (!expr.value) return
    // 连按运算符说明要改主意，替换掉最后一个
    expr.value = expr.value.slice(0, -1) + op
    return
  }
  expr.value = `${expr.value}${amountStr.value}${op}`
  amountStr.value = ''
  errors.amount = ''
}

function backspace() {
  if (amountStr.value) {
    amountStr.value = amountStr.value.slice(0, -1)
    return
  }
  if (!expr.value) return
  // 退到上一段：去掉末尾运算符，再把上一段数字放回输入区，
  // 保证 expr 末尾永远是运算符，接着输数字不会拼成 "128"
  const rest = expr.value.slice(0, -1)
  const tail = rest.match(/(\d*\.?\d+)$/)
  if (tail) {
    amountStr.value = tail[1]
    expr.value = rest.slice(0, rest.length - tail[1].length)
  } else {
    expr.value = rest
  }
}

function onPeriodsInput(event) {
  const cleaned = String(event.target.value || '').replace(/\D/g, '').slice(0, 3)
  if (event.target.value !== cleaned) event.target.value = cleaned
  form.periods = Number(cleaned) || 0
}

function toggleInstallment() {
  const next = !installmentEnabled.value
  installmentEnabled.value = next
  if (next) {
    if (splitEnabled.value) splitEnabled.value = false
    if (Number(form.periods) < 2) form.periods = 2
  }
}

function addSplitLine(prefillRemainder = true) {
  const rem = splitRemainder.value
  splitLines.value.push({
    id: ++splitLineSeq,
    category_id: null,
    amount: prefillRemainder && rem > 0 ? rem.toFixed(2) : ''
  })
}

function removeSplitLine(index) {
  if (splitLines.value.length <= 2) return
  splitLines.value.splice(index, 1)
}

function toggleSplit() {
  splitEnabled.value = !splitEnabled.value
  if (splitEnabled.value) {
    installmentEnabled.value = false
    if (!splitLines.value.length) {
      const total = draftTotal.value > 0 ? draftTotal.value.toFixed(2) : ''
      splitLines.value = [
        { id: ++splitLineSeq, category_id: form.category_id || null, amount: total },
        { id: ++splitLineSeq, category_id: null, amount: '' }
      ]
    }
  } else {
    const picked = splitLines.value.find(line => line.category_id)
    if (!form.category_id && picked) form.category_id = picked.category_id
    errors.category = ''
  }
}

function onSplitAmountInput(line, event) {
  let v = String(event.target.value || '').replace(/[^\d.]/g, '')
  const dot = v.indexOf('.')
  if (dot >= 0) v = v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, '').slice(0, 2)
  if (event.target.value !== v) event.target.value = v
  line.amount = v
  errors.category = ''
}

// 同一个商家之前记过账时，自动把常用分类与账户带出来，减少重复选择
function applyMerchantDefaults() {
  if (isEdit.value || splitEnabled.value || form.type !== TX.EXPENSE) return
  const key = form.merchant.trim().toLowerCase()
  if (!key) return
  const hit = merchantHistory.value.find(t =>
    String(t.merchant || '').trim().toLowerCase() === key && (t.category_id || t.account_id)
  )
  if (!hit) return
  let filled = false
  if (!form.category_id && hit.category_id) {
    const cat = categories.value.find(c => Number(c.id) === Number(hit.category_id) && c.type === TX.EXPENSE)
    if (cat) { form.category_id = cat.id; filled = true }
  }
  if (!form.account_id && hit.account_id) {
    const acc = accounts.value.find(a => Number(a.id) === Number(hit.account_id))
    if (acc) { form.account_id = acc.id; filled = true }
  }
  if (filled) showToast('已按历史记录带出分类/账户')
}

function toggleTag(id) {
  const idx = form.tag_ids.indexOf(id)
  if (idx >= 0) form.tag_ids.splice(idx, 1)
  else form.tag_ids.push(id)
}

async function addTag() {
  const name = newTagName.value.trim()
  if (!name) return
  if (tags.value.some(t => t.name === name)) {
    showToast('标签已存在')
    return
  }
  try {
    await createTag({ name })
    tags.value = await getTags()
    const created = tags.value.find(t => t.name === name)
    if (created) form.tag_ids.push(created.id)
    newTagName.value = ''
    showTagInput.value = false
  } catch (e) {
    showToast('新建标签失败: ' + e.message)
  }
}

function showToast(msg) {
  toastMsg.value = msg
  setTimeout(() => { toastMsg.value = '' }, 2000)
}

// 必填校验：金额、分类、账户三项缺一不可，转账则要求两个账户
// 报错同时落到字段上，用户能直接看到是哪一块没填
function validate() {
  errors.amount = ''
  errors.category = ''
  errors.account = ''

  if (isEdit.value && refundRecords.value.length && form.type !== TX.EXPENSE) {
    errors.amount = '这笔支出已有退款记录，不能改类型'
    return errors.amount
  }
  if (!draftTotal.value || draftTotal.value <= 0) {
    errors.amount = expr.value ? '算式算出来不是正数，检查下减号' : '请先输入金额'
    return errors.amount
  }
  if (editingRefund.value && draftTotal.value > refundRemaining.value + 0.005) {
    errors.amount = `退款金额超过可退余额 ¥${refundRemainingText.value}`
    return errors.amount
  }
  if (isEdit.value && !editingRefund.value && refundRecords.value.length &&
      draftTotal.value + 0.005 < refundedAmount.value) {
    errors.amount = `已有退款 ¥${refundedAmountText.value}，原支出金额不能低于已退款总额`
    return errors.amount
  }
  if (repayOp.value && repaySplitError.value) {
    errors.amount = repaySplitError.value
    return errors.amount
  }
  if (form.type !== TX.TRANSFER && !splitEnabled.value) {
    const picked = categories.value.find(c => Number(c.id) === Number(form.category_id))
    if (!picked) {
      errors.category = '请选择一个分类'
      return errors.category
    }
    if (picked.type !== form.type) {
      errors.category = '所选分类与收支类型不匹配，请重新选择'
      return errors.category
    }
  }
  if (form.type === TX.EXPENSE && splitEnabled.value) {
    if (splitLines.value.length < 2) {
      errors.category = '拆分支出至少需要两笔'
      return errors.category
    }
    let sum = 0
    for (const line of splitLines.value) {
      if (!line.category_id) {
        errors.category = '请为每一笔拆分选择分类'
        return errors.category
      }
      const cat = categories.value.find(c => Number(c.id) === Number(line.category_id))
      if (!cat || cat.type !== TX.EXPENSE) {
        errors.category = '拆分里的分类与支出类型不匹配'
        return errors.category
      }
      const amt = Math.round((Number(line.amount) || 0) * 100) / 100
      if (!(amt > 0)) {
        errors.category = '每一笔拆分的金额要大于 0'
        return errors.category
      }
      sum += amt
    }
    sum = Math.round(sum * 100) / 100
    const total = Math.round((Number(draftTotal.value) || 0) * 100) / 100
    if (Math.abs(total - sum) >= 0.005) {
      errors.category = `拆分金额合计 ¥${sum.toFixed(2)} 与总金额 ¥${total.toFixed(2)} 不一致`
      return errors.category
    }
  }
  if (form.type === TX.TRANSFER && activeOpDef.value) {
    const op = activeOpDef.value
    const specialAcc = accounts.value.find(a => Number(a.id) === Number(selectedSpecialId.value))
    if (!selectedSpecialId.value || !specialAcc || specialAcc.type !== op.type) {
      errors.account = `请选择${op.accountLabel}`
      return errors.account
    }
    const counterAcc = accounts.value.find(a => Number(a.id) === Number(selectedCounterId.value))
    if (!selectedCounterId.value || !counterAcc || !opCounterOptions.value.some(a => Number(a.id) === counterAcc.id)) {
      errors.account = `请选择${op.counterLabel}`
      return errors.account
    }
    if (Number(form.account_id) === Number(form.to_account_id)) {
      errors.account = '转出和转入账户不能相同'
      return errors.account
    }
  } else {
    if (!form.account_id) {
      errors.account = form.type === TX.TRANSFER ? '请选择转出账户' : '请选择账户'
      // 折叠态下按钮可能藏在「全部」里，顺手展开，避免提示了还找不到
      showAllAccounts.value = true
      return errors.account
    }
    const pickedAcc = accounts.value.find(a => Number(a.id) === Number(form.account_id))
    if (form.type !== TX.TRANSFER && isSpecialAccount(pickedAcc)) {
      errors.account = '借出、借入和投资账户不支持直接记支出/收入，请使用上方账户操作'
      return errors.account
    }
    if (form.type === TX.TRANSFER) {
      if (!form.to_account_id) {
        errors.account = '请选择转入账户'
        showAllToAccounts.value = true
        return errors.account
      }
      const toAcc = accounts.value.find(a => Number(a.id) === Number(form.to_account_id))
      if (isSpecialAccount(pickedAcc) || isSpecialAccount(toAcc)) {
        errors.account = '借出、借入和投资账户请使用上方「账户操作」记账'
        return errors.account
      }
      if (Number(form.account_id) === Number(form.to_account_id)) {
        errors.account = '转出和转入账户不能相同'
        return errors.account
      }
    }
  }
  if (!form.date) return '请选择日期'
  // 投资转账的金额/账户与持仓绑定，编辑只允许改备注等附属信息，想改金额就删除冲正后重记
  if (isEdit.value && editShareLocked.value && originalTransfer.value) {
    const orig = originalTransfer.value
    const changedAmount = Math.abs((Number(draftTotal.value) || 0) - (Number(orig.amount) || 0)) >= 0.005
    const changedTargets = form.type !== orig.type ||
      Number(form.account_id) !== Number(orig.account_id) ||
      Number(form.to_account_id) !== Number(orig.to_account_id)
    if (changedAmount || changedTargets) {
      errors.amount = editShareLockMessage.value
      return errors.amount
    }
  }
  // 投资账户参与的新转账必须能算出份额，否则钱动了、持仓没动，金额就全错了
  if (form.type === TX.TRANSFER && !isEdit.value) {
    const plan = investPlan.value
    const amount = Number(draftTotal.value) || 0
    if (investFromAcc.value) {
      if (!plan?.out) {
        const held = Number(investFromAcc.value.shares) || 0
        errors.amount = held > 0
          ? '没取到卖出单价，请先在下方填写成交价'
          : '这个投资账户没有持仓，无法卖出'
        return errors.amount
      }
      if (!(plan.out.shares > 0)) {
        errors.amount = '金额太小，折算不出卖出份额'
        return errors.amount
      }
      if (amount > plan.out.value + 0.005) {
        errors.amount = `卖出金额超过持仓市值 ¥${plan.out.value.toFixed(2)}，请改小金额`
        return errors.amount
      }
    }
    if (investToAcc.value) {
      if (!plan?.in) {
        errors.amount = '没取到买入单价，请先在下方填写成交价'
        return errors.amount
      }
      if (!(plan.in.shares > 0)) {
        errors.amount = '金额太小，折算不出买入份额'
        return errors.amount
      }
    }
  }
  if (installmentEnabled.value && Number(form.periods) < 2) return '分期期数至少为 2'
  return ''
}

async function save() {
  if (saving.value) return
  const error = validate()
  if (error) {
    showToast(error)
    return
  }
  // 只在新建支出时预检预算：编辑改的是已有那笔，按全额再算一遍会误报
  if (!isEdit.value && form.type === TX.EXPENSE && !splitEnabled.value) {
    const warn = await detectBudgetWarn()
    if (warn) {
      budgetWarn.value = warn
      return
    }
  }
  await persist()
}

async function confirmSave() {
  budgetWarn.value = null
  await persist()
}

// 预算预检：只有「本次跨过 80% / 100% 阈值」才提醒，
// 已经超支的情况下每笔都弹会变成噪音
async function detectBudgetWarn() {
  const amount = Number(draftTotal.value) || 0
  if (amount <= 0) return null
  try {
    const [budgets, trans] = await Promise.all([
      getBudgets(),
      getTransactions({ type: TX.EXPENSE })
    ])
    const lines = []
    for (const b of budgets) {
      if (!b.enabled) continue
      if (b.scope !== 'total' && !budgetCategoryIds(b).includes(Number(form.category_id))) continue
      const progress = budgetProgress(b, trans)
      const range = progress.range || {}
      // 只对落在当前预算周期的这笔预警：补记上个月的账不该弹本期预算
      if (!range.start || form.date < range.start || form.date > range.end) continue
      const available = Number(progress.available) || 0
      const before = Number(progress.percent) || 0
      const used = progress.used + amount
      const after = available > 0 ? (used / available) * 100 : 100
      const over = available > 0 ? used > available : used > 0
      const crossedOver = over && before <= 100
      const crossedWarn = !over && after >= 80 && before < 80
      if (!crossedOver && !crossedWarn) continue
      const label = b.scope === 'total'
        ? '总预算'
        : `${b.name || b.category_name || '分类'}预算`
      const tail = over ? `，超支 ¥${(used - available).toFixed(2)}` : ''
      lines.push(`${label}：本次后已用 ¥${used.toFixed(2)} / ¥${available.toFixed(2)}（${after.toFixed(0)}%）${tail}`)
    }
    return lines.length ? { lines } : null
  } catch {
    // 预算查不到不该挡住记账主流程
    return null
  }
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100
}

// 还款利息单独建分类：借入利息算支出、借出利息算收入，之后在报表/预算里能单独看到
async function ensureRepayInterestCategory(type) {
  const name = type === TX.EXPENSE ? '利息' : '利息收入'
  const list = await getCategories(type)
  const hit = list.find(c => c.name === name)
  if (hit) return hit.id
  await createCategory({ name, icon: type === TX.EXPENSE ? '💸' : '📈', type })
  const refreshed = await getCategories(type)
  return refreshed.find(c => c.name === name)?.id || null
}

async function persist() {
  if (saving.value) return
  saving.value = true
  const totalAmount = effectiveAmount.value
  const interestAmount = repaySplitVisible.value ? repayInterestValue.value : 0
  const principalAmount = interestAmount > 0 ? round2(totalAmount - interestAmount) : totalAmount
  form.amount = totalAmount
  const payload = {
    ...form,
    amount: principalAmount,
    // 转账不记分类和报销
    category_id: form.type === TX.TRANSFER ? null : form.category_id,
    reimburse_status: form.type === TX.TRANSFER ? 'none' : form.reimburse_status
  }
  if (editingRefund.value) {
    payload.type = TX.EXPENSE
    payload.amount = -round2(totalAmount)
    payload.refund_of = refundOriginalId.value
    payload.reimburse_status = 'none'
    payload.category_id = form.category_id
  }
  // 仅新建投资卖出记录已实现盈亏；编辑沿用库里原值（updateTransaction 会保留）
  if (form.type === TX.TRANSFER && !isEdit.value) {
    payload.realized_pnl = investPlan.value?.out?.realized ?? 0
  }
  try {
    if (isEdit.value) {
      await updateTransaction({ ...payload, id: props.id })
      savedTip.value = editingRefund.value ? '退款已更新' : '修改已保存'
    } else if (form.type === TX.EXPENSE && splitEnabled.value) {
      const groupId = `split-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const lines = splitLines.value.map(line => ({
        type: TX.EXPENSE,
        amount: round2(Number(line.amount)),
        category_id: Number(line.category_id),
        account_id: form.account_id,
        merchant: form.merchant || '',
        note: form.note || '',
        reimburse_status: form.reimburse_status || 'none',
        date: form.date,
        split_group: groupId,
        tag_ids: form.tag_ids
      }))
      await createSplitTransactions(lines)
      savedTip.value = `已保存 拆分支出 ¥${totalAmount.toFixed(2)}（${lines.length} 笔）`
      refreshUsage()
    } else if (installmentEnabled.value && form.type === TX.EXPENSE) {
      await createInstallment({
        name: form.note || categoryName() || '分期',
        total_amount: form.amount,
        periods: form.periods,
        category_id: form.category_id,
        account_id: form.account_id,
        note: form.note,
        start_date: form.date
      })
      savedTip.value = `已生成 ${form.periods} 期账单`
      refreshUsage()
    } else if (form.type === TX.TRANSFER && sharePatches.value.length) {
      // 份额与流水一起落库：只记流水的话投资账户市值不会变，
      // 用户会看到「基金卖了、市值少没少」两头对不上
      await createTransferWithShares({
        ...payload,
        note: payload.note || describeTransferNote(investPlan.value)
      }, sharePatches.value)
      savedTip.value = `已保存 转账 ¥${(Number(form.amount) || 0).toFixed(2)}${shareTipSuffix()}`
      refreshUsage()
    } else if (form.type === TX.TRANSFER && interestAmount > 0) {
      // 本金走转账，利息单独记一笔收支：现金账户两边加起来才是用户输入的还款总额
      const isBorrow = repayOp.value?.type === 'borrow'
      const interestType = isBorrow ? TX.EXPENSE : TX.INCOME
      const categoryId = await ensureRepayInterestCategory(interestType)
      const principalId = await createTransaction(payload)
      try {
        await createTransaction({
          type: interestType,
          amount: interestAmount,
          category_id: categoryId,
          account_id: selectedCounterId.value,
          merchant: form.merchant || '',
          note: `${form.note ? `${form.note} · ` : ''}${isBorrow ? '借入利息' : '借出利息'}`,
          date: form.date,
          tag_ids: form.tag_ids
        })
      } catch (e) {
        // 第二笔失败时把本金腿退回，避免只落账一半
        await deleteTransaction(principalId)
        throw e
      }
      savedTip.value = `已保存 ${repayOp.value.label} ¥${totalAmount.toFixed(2)}（本金 ¥${principalAmount.toFixed(2)} + 利息 ¥${interestAmount.toFixed(2)}）`
      refreshUsage()
    } else {
      await createTransaction(payload)
      const label = form.type === TX.TRANSFER
        ? (activeOpDef.value?.label || '转账')
        : (categoryName() || (form.type === TX.INCOME ? '收入' : '支出'))
      savedTip.value = `已保存 ${label} ¥${(Number(form.amount) || 0).toFixed(2)}`
      // 刚记的这笔会影响「常用」排序，回列表前顺手刷新
      refreshUsage()
    }
    savedMode.value = true
  } catch (e) {
    showToast('保存失败: ' + e.message)
  } finally {
    saving.value = false
  }
}

// 收工：回到上一页（编辑保存后也是这条路径）
function finishSave() {
  router.back()
}

// 再记一笔：只清金额与备注，保留分类/账户/日期，连续记多笔时少点几次返回
function saveAnother() {
  savedMode.value = false
  savedTip.value = ''
  expr.value = ''
  amountStr.value = ''
  form.amount = 0
  form.merchant = ''
  form.note = ''
  form.tag_ids = []
  form.reimburse_status = 'none'
  form.installment_id = null
  installmentEnabled.value = false
  form.periods = 2
  autoSource.value = ''
  repayInterest.value = ''
  splitEnabled.value = false
  splitLines.value = []
  errors.amount = ''
  errors.category = ''
  errors.account = ''
  keypadCollapsed.value = false
  document.querySelector('.scroll-body')?.scrollTo?.({ top: 0, behavior: 'smooth' })
}

function categoryName() {
  const cat = categories.value.find(c => c.id === form.category_id)
  return cat?.name || ''
}

// 保存后的提示顺便报一下持仓变化，否则用户不知道份额已经被同步改掉了
function shareTipSuffix() {
  const parts = []
  if (investPlan.value?.out) parts.push(describeTransferShare(investPlan.value.out))
  if (investPlan.value?.in) parts.push(describeTransferBuy(investPlan.value.in))
  return parts.length ? `；${parts.join('；')}` : ''
}

async function doDelete() {
  try {
    await deleteTransaction(props.id)
    showToast(editingRefund.value ? '已删除退款记录' : (editShareEffectPresent.value ? '已删除，持仓已恢复' : '已删除'))
    confirmDelete.value = false
    setTimeout(() => router.back(), 500)
  } catch (e) {
    showToast('删除失败: ' + e.message)
  }
}

// 刚记完一笔后重新拉频次：「常用」排序要立刻反映这次记账
async function refreshUsage() {
  try {
    const stats = await getUsageStats()
    usage.categories = stats?.categories || {}
    usage.accounts = stats?.accounts || {}
  } catch {
    // 拿不到频次就保持原排序，不影响继续记账
  }
}

onMounted(async () => {
  try {
    const [cats, accs, tgs, stats, typeList, recentExpense] = await Promise.all([
      getCategories(), getAccounts(), getTags(), getUsageStats(), getAccountTypes(),
      getTransactions({ type: TX.EXPENSE, limit: 200 })
    ])
    categories.value = cats
    accounts.value = accs
    accountTypes.value = typeList
    tags.value = tgs
    merchantHistory.value = recentExpense || []
    // 拿不到频次也不影响记账，排序自然回落到用户设定顺序
    usage.categories = stats?.categories || {}
    usage.accounts = stats?.accounts || {}
    // 转账时要按「金额 ÷ 单价」算份额，getAccounts 里没有行情价，
    // 异步补一下：失败就退到成本价，不能阻塞记账页打开
    if (accs.some(a => a.type === 'investment')) {
      valueAccounts(accs)
        .then(list => { accounts.value = list })
        .catch(() => {})
    }
  } catch (e) {
    showToast('加载数据失败: ' + e.message)
  }

  if (isEdit.value) {
    try {
      const t = await getTransactionById(props.id)
      if (t) {
        const isRefund = Boolean(t.refund_of)
        if (isRefund) {
          editingRefund.value = true
          refundOriginalId.value = Number(t.refund_of)
          const [orig, refunds] = await Promise.all([
            getTransactionById(t.refund_of),
            getTransactions({ refundOf: t.refund_of })
          ])
          refundBaseAmount.value = Number(orig?.amount) || 0
          refundRecords.value = refunds.filter(r => Number(r.id) !== Number(t.id))
        } else if (t.type === TX.EXPENSE) {
          refundBaseAmount.value = Number(t.amount) || 0
          refundRecords.value = await getTransactions({ refundOf: Number(t.id) })
        }
        form.type = isRefund ? TX.EXPENSE : t.type
        const editAmount = Math.abs(Number(t.amount) || 0)
        form.amount = editAmount
        amountStr.value = String(editAmount)
        form.category_id = t.category_id
        form.account_id = t.account_id
        form.to_account_id = t.to_account_id
        form.merchant = t.merchant || ''
        form.note = t.note
        form.date = t.date?.split(' ')[0] || t.date
        form.reimburse_status = isRefund ? 'none' : (t.reimburse_status || 'none')
        form.installment_id = t.installment_id || null
        autoSource.value = t.auto_source || ''
        form.tag_ids = (t.tags || []).map(g => g.id)
        syncOpFromAccounts()
        originalTransfer.value = {
          type: t.type,
          amount: Number(t.amount) || 0,
          account_id: t.account_id,
          to_account_id: t.to_account_id
        }
        editShareEffectPresent.value = Boolean(String(t.share_effect || '').trim())
        const editFrom = accounts.value.find(a => Number(a.id) === Number(t.account_id))
        const editTo = accounts.value.find(a => Number(a.id) === Number(t.to_account_id))
        editShareLocked.value = t.type === TX.TRANSFER && (
          editShareEffectPresent.value || editFrom?.type === 'investment' || editTo?.type === 'investment'
        )
      }
    } catch (e) {
      showToast('加载记录失败: ' + e.message)
    }
    return
  }

  // 首页右滑「复制」带过来的一笔：只预填，不直接落库
  const copied = window.history.state?.copy
  if (copied) {
    applyCopy(copied)
    try {
      // 用完清掉，避免刷新页面又填一遍
      window.history.replaceState({ ...window.history.state, copy: null }, '')
    } catch {
      // 个别环境不支持替换历史状态，忽略即可
    }
  } else {
    applyRouteAccount()
  }
})

// 账户明细页右下角「记一笔」带过来的账户：只预选账户，其余照常填
function applyRouteAccount() {
  const presetId = Number(route.query?.accountId)
  if (!presetId) return
  const acc = accounts.value.find(a => Number(a.id) === presetId)
  if (!acc) return
  // 从借出 / 借入 / 投资账户明细进来，默认落到对应操作模式（借出账户记为收回等）
  if (ACCOUNT_OPS.some(op => op.type === acc.type)) {
    if (form.type !== TX.TRANSFER) switchType(TX.TRANSFER)
    form.account_id = acc.id
    syncOpFromAccounts()
    return
  }
  form.account_id = acc.id
}

function applyCopy(data) {
  form.type = [TX.EXPENSE, TX.INCOME, TX.TRANSFER].includes(data.type) ? data.type : TX.EXPENSE
  form.amount = Number(data.amount) || 0
  amountStr.value = data.amount ? String(data.amount) : ''
  expr.value = ''
  form.category_id = data.category_id ?? null
  form.account_id = data.account_id ?? null
  form.to_account_id = data.to_account_id ?? null
  form.merchant = data.merchant || ''
  form.note = data.note || ''
  form.reimburse_status = data.reimburse_status || 'none'
  form.tag_ids = Array.isArray(data.tag_ids) ? data.tag_ids.map(Number) : []
  // 复制出来的是今天这一笔，日期不带过来
  form.date = new Date().toISOString().split('T')[0]
  syncOpFromAccounts()
  showToast('已复制上一笔，改完点保存')
}
</script>

<style scoped>
.add-page {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg);
}
/* 中间内容独立滚动，数字键盘与保存按钮始终固定在底部 */
.scroll-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
}
/* 自动收益提示：低对比度的说明条，不干扰金额输入 */
.auto-earn-tip {
  margin: 10px 16px 0;
  padding: 9px 12px;
  border-radius: 10px;
  background: var(--primary-light);
  color: var(--primary);
  font-size: 11px;
  line-height: 1.6;
}
.amount-display {
  position: sticky;
  top: 0;
  z-index: 6;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: center;
  gap: 4px;
  padding: 12px 16px;
}
.amount-display .value {
  font-size: 34px;
}
/* 借出 / 借入 / 投资账户的操作入口 */
.op-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 2px 16px 6px;
}
.op-chip {
  padding: 7px 14px;
  border-radius: 16px;
  border: 1.5px solid transparent;
  background: var(--fill);
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
  transition: all 0.2s;
  user-select: none;
  -webkit-user-select: none;
}
.op-chip.active {
  border-color: var(--primary);
  background: var(--primary-light);
  color: var(--primary);
  font-weight: 600;
}
.op-tip {
  margin: 0 16px 8px;
  padding: 8px 12px;
  border-radius: 10px;
  background: var(--primary-light);
  color: var(--primary);
  font-size: 11px;
  line-height: 1.6;
}
/* 小屏下压缩分类网格与键盘高度，把纵向空间让给可滚动内容区 */
.category-grid {
  padding: 8px 16px;
}
.category-item {
  padding: 8px 4px;
}
.category-item .cat-icon {
  font-size: 22px;
  margin-bottom: 2px;
}
/* 拆分记账：每行选分类 + 填金额 */
.split-editor {
  padding: 6px 16px 8px;
}
.split-line {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}
.split-cat {
  flex: 1;
  min-width: 0;
  padding: 9px 10px;
  font-size: 13px;
}
.split-amt {
  width: 96px;
  flex-shrink: 0;
  padding: 9px 10px;
  text-align: right;
  font-size: 14px;
}
.split-del {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--danger-light);
  color: var(--danger);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
  cursor: pointer;
  flex-shrink: 0;
}
.split-add-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 2px;
}
.split-add {
  font-size: 13px;
  font-weight: 550;
  color: var(--primary);
  cursor: pointer;
  padding: 4px 0;
}
.split-total {
  font-size: 11px;
  color: var(--text-tertiary);
}
.installment-hint {
  font-size: 12px;
  color: var(--primary);
  font-weight: 500;
}
/* 投资账户换算：转账时实时告诉用户会卖掉/买入多少份额 */
.share-calc {
  margin: 4px 16px 8px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--primary-light);
}
.share-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--primary);
  margin-bottom: 6px;
}
.share-row + .share-row {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed var(--primary-soft);
}
.share-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--text-secondary);
}
.share-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.share-price {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  white-space: nowrap;
}
.share-price-input {
  width: 72px;
  padding: 3px 6px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--card);
  font-size: 12px;
  color: var(--text);
  text-align: right;
}
.share-fee-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 4px;
  font-size: 11px;
  color: var(--text-secondary);
}
.share-fee-input-wrap {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
.share-fee-input {
  width: 56px;
  padding: 3px 6px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--card);
  font-size: 12px;
  color: var(--text);
  text-align: right;
}
.share-desc {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text);
}
.share-tip {
  margin-top: 6px;
  font-size: 11px;
  line-height: 1.6;
  color: var(--text-tertiary);
}
.share-warn {
  margin-top: 4px;
  font-size: 11px;
  line-height: 1.6;
  color: var(--danger);
}
/* 借出/借入还款的本息拆分 */
.repay-split {
  margin: 4px 16px 8px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--fill);
}
.split-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  margin-bottom: 8px;
}
.split-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.split-row .form-label {
  margin: 0;
  flex-shrink: 0;
}
.split-input {
  flex: 1;
  min-width: 0;
  padding: 9px 12px;
  text-align: right;
}
.split-unit {
  font-size: 12px;
  color: var(--text-secondary);
  flex-shrink: 0;
}
.split-desc {
  margin-top: 6px;
  font-size: 11px;
  line-height: 1.6;
  color: var(--text-secondary);
}
.keypad-area {
  flex-shrink: 0;
  background: var(--card);
  padding-bottom: env(safe-area-inset-bottom, 0);
  box-shadow: 0 -6px 20px -12px rgba(10, 18, 32, 0.16);
}
.page-header {
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  padding: 14px 16px;
}
.back-btn, .delete-btn {
  position: absolute;
  font-size: 14px;
  cursor: pointer;
  padding: 4px 8px;
}
.back-btn { left: 12px; }
.delete-btn { right: 12px; color: var(--danger); }

.section-title {
  font-size: 13px;
  color: var(--text-secondary);
  padding: 12px 16px 4px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.section-action {
  color: var(--primary);
  font-size: 13px;
  cursor: pointer;
  padding: 2px 4px;
}
.inline-tip {
  font-size: 12px;
  color: var(--text-secondary);
  padding: 4px 16px 8px;
}
/* 必填标记与字段级报错 */
.required {
  color: var(--danger);
  margin-left: 2px;
}
.field-error {
  padding: 0 16px 8px;
  font-size: 12px;
  color: var(--danger);
}
.amount-error {
  width: 100%;
  text-align: center;
  font-size: 12px;
  color: var(--danger);
}
/* 算式实时结果：只在出现运算符时占一行 */
.calc-preview {
  width: 100%;
  text-align: center;
  font-size: 13px;
  font-weight: 500;
  color: var(--primary);
}
/* 预算提醒弹窗正文 */
.warn-title {
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 8px;
}
.warn-line {
  font-size: 13px;
  line-height: 1.7;
  color: var(--text-secondary);
}
.amount-display.invalid .value {
  color: var(--danger);
}

/* 展开态：账户按类型分区块，每块可单独收起 */
.account-group {
  margin-bottom: 2px;
}
.group-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 16px 2px;
  font-size: 12px;
  color: var(--text-tertiary);
  cursor: pointer;
  user-select: none;
}
.group-count {
  margin-left: 4px;
}
.group-arrow {
  font-size: 13px;
  transition: transform 0.2s;
}
.group-arrow.folded {
  transform: rotate(-90deg);
}

/* 展开/收起只留实心箭头：⌄ 展开、⌃ 收起 */
/* 热区靠 padding 放大到约 30px 高，再用负 margin 抵掉，标题行高度不受影响 */
.fold-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-tertiary);
  padding: 8px 12px;
  margin: -8px -4px -8px 0;
  cursor: pointer;
  transition: transform 0.2s;
  user-select: none;
  -webkit-user-select: none;
}
.fold-btn svg,
.keypad-toggle-icon svg,
.group-arrow svg {
  display: block;
  width: 12px;
  height: 12px;
  fill: currentColor;
}
.fold-btn.folded {
  transform: rotate(180deg);
}

/* 键盘收起条 */
.keypad-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 6px 16px 4px;
  color: var(--text-tertiary);
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
  touch-action: manipulation;
}
.keypad-toggle-icon {
  transition: transform 0.2s;
}
.keypad-toggle-icon.folded {
  transform: rotate(180deg);
}

.account-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 16px;
}
.account-chip {
  padding: 8px 14px;
  border-radius: 20px;
  background: var(--card);
  font-size: 13px;
  cursor: pointer;
  border: 2px solid transparent;
  transition: all 0.2s;
}
.account-chip.selected {
  border-color: var(--primary);
  background: var(--primary-light);
  color: var(--primary);
}

/* 标签 */
.tag-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 4px 16px 8px;
}
.tag-create-row {
  display: flex;
  gap: 8px;
  padding: 4px 16px 8px;
}
.tag-input { flex: 1; padding: 9px 12px; }
.tag-add-btn { flex-shrink: 0; padding: 0 16px; }

/* 分段控件：基础样式见全局，这里只留页边距 */
.segmented {
  margin: 0 16px;
}

/* 开关行：基础样式见全局，这里只留内边距 */
.switch-row {
  padding: 10px 16px;
}

.installment-config {
  padding: 0 16px 8px;
}
.installment-config .form-input {
  margin-bottom: 4px;
}

.numpad {
  padding: 8px 16px;
  background: var(--card);
}
.numpad-row {
  display: flex;
  gap: 6px;
  margin-bottom: 5px;
}
.num-key {
  flex: 1;
  padding: 11px;
  border: none;
  border-radius: 14px;
  background: var(--fill);
  font-size: 20px;
  font-weight: 550;
  color: var(--text);
  cursor: pointer;
  transition: background 0.1s;
  touch-action: manipulation;
  user-select: none;
  -webkit-user-select: none;
}
.num-key:active { background: var(--fill-strong); }
.num-key.backspace { background: var(--danger-light); color: var(--danger); }
/* 运算符键：与数字区分开，一眼能看出这是加减 */
.num-key.op-key {
  background: var(--primary-light);
  color: var(--primary);
  font-weight: 600;
}

/* 保存成功后的收工态 */
.saved-panel {
  padding: 12px 16px 14px;
}
.saved-hint {
  font-size: 13px;
  color: var(--text-secondary);
  text-align: center;
  margin-bottom: 10px;
}
.saved-actions {
  display: flex;
  gap: 12px;
}
.saved-actions .btn {
  flex: 1;
}

.save-btn {
  display: flex;
  width: calc(100% - 32px);
  margin: 4px 16px 12px;
}

/* 退款：原支出上的退款汇总、退款列表与登记弹窗 */
.refund-tip {
  background: var(--primary-light);
  color: var(--primary);
}
.refund-card {
  margin: 4px 16px 12px;
  padding: 12px 14px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
}
.refund-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--text-secondary);
}
.refund-remain {
  color: var(--primary);
  font-weight: 600;
}
.refund-done {
  color: var(--success);
  font-weight: 600;
}
.refund-list {
  margin-top: 8px;
  border-top: 1px solid var(--border);
}
.refund-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding: 8px 0;
  font-size: 12px;
  border-bottom: 1px solid var(--border);
  cursor: pointer;
}
.refund-item:last-child { border-bottom: none; }
.refund-item-main {
  flex: 1;
  min-width: 0;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.refund-item-amt {
  flex-shrink: 0;
  color: var(--success);
  font-weight: 600;
}
.refund-btn {
  width: 100%;
  margin-top: 10px;
}
.refund-modal {
  display: flex;
  flex-direction: column;
  max-height: 86vh;
  overflow: hidden;
}
.refund-modal .modal-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 4px 0;
}
.refund-modal .modal-actions {
  flex-shrink: 0;
  display: flex;
  gap: 12px;
  padding-top: 12px;
  margin-top: 8px;
  border-top: 1px solid var(--border);
}
.refund-modal .modal-actions .btn { flex: 1; }
</style>
