export default {
  IconBtn: {
    icon: true,
    color: 'default',
    variant: 'text',
    VIcon: {
      size: 20,
    },
  },
  VAlert: {
    VBtn: {
      color: undefined,
    },
  },
  VAvatar: {
    // ℹ️ Remove after next release
    variant: 'flat',
    VIcon: {
      size: 24,
    },
  },
  VBadge: {
    // set v-badge default color to primary
    color: 'primary',
  },
  VBtn: {
    // set v-btn default color to primary
    color: 'primary',
    elevation: 0,
  },
  VCard: {
    elevation: 0,
    rounded: 'lg',
  },
  VMenu: {
    elevation: 0,
    transition: 'mp-popover-transition',
  },
  VChip: {
    elevation: 0,
  },
  VBottomSheet: {
    elevation: 0,
    transition: 'mp-bottom-sheet-transition',
  },
  VDialog: {
    elevation: 0,
    rounded: 'lg',
    transition: 'mp-dialog-transition',
  },
  VExpansionPanels: {
    elevation: 0,
  },
  VList: {
    color: 'primary',
    density: 'compact',
    elevation: 0,
  },
  VListItem: {
    density: 'compact',
    rounded: 'md',
  },
  VPagination: {
    activeColor: 'primary',
  },
  VTabs: {
    // set v-tabs default color to primary
    color: 'primary',
    VSlideGroup: {
      showArrows: true,
    },
  },
  VTooltip: {
    // 全局默认延迟显示，避免鼠标快速划过列表或图标栏时秒弹遮挡视线
    location: 'top',
    openDelay: 420,
    closeDelay: 60,
    transition: 'mp-popover-transition',
  },
  VCheckboxBtn: {
    color: 'primary',
    hideDetails: 'auto',
  },
  VCheckbox: {
    // set v-checkbox default color to primary
    color: 'primary',
    hideDetails: 'auto',
  },
  VRadioGroup: {
    color: 'primary',
    hideDetails: 'auto',
  },
  VRadio: {
    color: 'primary',
    hideDetails: 'auto',
  },
  VSelect: {
    variant: 'outlined',
    color: 'primary',
    hideDetails: 'auto',
    menuProps: { elevation: 0, offset: 4, contentClass: 'mp-dropdown-menu' },
  },
  VRangeSlider: {
    // set v-range-slider default color to primary
    color: 'primary',
    density: 'comfortable',
    thumbLabel: true,
    hideDetails: 'auto',
  },
  VRating: {
    // set v-rating default color to primary
    color: 'rgba(var(--v-theme-on-background),0.23)',
    activeColor: 'warning',
    halfIncrements: true,
  },
  VProgressCircular: {
    // set v-progress-circular default color to primary
    color: 'primary',
  },
  VSlider: {
    // set v-slider default color to primary
    color: 'primary',
    hideDetails: 'auto',
  },
  VTextField: {
    variant: 'outlined',
    color: 'primary',
    hideDetails: 'auto',
  },
  VAutocomplete: {
    variant: 'outlined',
    color: 'primary',
    hideDetails: 'auto',
    menuProps: { elevation: 0, offset: 4, contentClass: 'mp-dropdown-menu' },
  },
  VCombobox: {
    variant: 'outlined',
    color: 'primary',
    hideDetails: 'auto',
    menuProps: { elevation: 0, offset: 4, contentClass: 'mp-dropdown-menu' },
  },
  VFileInput: {
    variant: 'outlined',
    color: 'primary',
    hideDetails: 'auto',
  },
  VTextarea: {
    variant: 'outlined',
    color: 'primary',
    hideDetails: 'auto',
  },
  VSwitch: {
    // set v-switch default color to primary
    color: 'primary',
    density: 'compact',
    inset: true,
    hideDetails: 'auto',
  },
}
