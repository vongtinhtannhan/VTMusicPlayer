; NSIS Custom Script for VT Music Player Pro
; Author: Vong Tinh Tan Nhan - VPP Dang Ngoan (https://vppdangngoan.shop)

!macro customInit
  ; Close any running instance of VT Music Player Pro before installing/updating
  nsExec::Exec 'taskkill /F /IM "VT Music Player Pro.exe"'
!macroend

!define MUI_FINISHPAGE_SHOWREADME "$INSTDIR\guide.html"
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Mở Hướng dẫn sử dụng & Giới thiệu tính năng (Tác giả: Vong Tình Tán Nhân - VPP Đặng Ngoan)"

!macro customInstall
  CreateShortCut "$SMPROGRAMS\VT Music Player Pro\Hướng dẫn sử dụng & Giới thiệu tính năng.lnk" "$INSTDIR\guide.html" "" "$INSTDIR\VT Music Player Pro.exe" 0
!macroend
