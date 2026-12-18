; The page of the Windows installer that asks which file types NabuEdit should open.
; It comes after the files are installed. Silent and passive installations skip it.
; ${U+00FC} and the like are umlauts. Written out, they would depend on how makensis reads the file.

!include nsDialogs.nsh

!define NABU_CLASS "NabuEdit.Document"
!define NABU_CAPABILITIES "Software\NabuEdit\Capabilities"
!define NABU_USER_CHOICE "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts"

; One line per file type: extension, the position of its check box in percent and dialog units, and whether it
; is checked at first. Programs, web pages and tables usually open elsewhere, so the user has to ask for those.
; Batch files and PowerShell scripts are left out: a double click runs them.
!macro NabuEachType ACTION
  !insertmacro ${ACTION} "txt" 0 36 1
  !insertmacro ${ACTION} "log" 20 36 1
  !insertmacro ${ACTION} "json" 40 36 1
  !insertmacro ${ACTION} "jsonc" 60 36 1
  !insertmacro ${ACTION} "json5" 80 36 1
  !insertmacro ${ACTION} "yaml" 0 47 1
  !insertmacro ${ACTION} "yml" 20 47 1
  !insertmacro ${ACTION} "xml" 40 47 1
  !insertmacro ${ACTION} "md" 60 47 1
  !insertmacro ${ACTION} "adoc" 80 47 1
  !insertmacro ${ACTION} "sql" 0 58 1
  !insertmacro ${ACTION} "sh" 20 58 1
  !insertmacro ${ACTION} "ini" 40 58 1
  !insertmacro ${ACTION} "toml" 60 58 1
  !insertmacro ${ACTION} "properties" 80 58 1
  !insertmacro ${ACTION} "env" 0 69 1
  !insertmacro ${ACTION} "tf" 20 69 1
  !insertmacro ${ACTION} "hcl" 40 69 1
  !insertmacro ${ACTION} "csv" 60 69 0
  !insertmacro ${ACTION} "tsv" 80 69 0
  !insertmacro ${ACTION} "py" 0 80 0
  !insertmacro ${ACTION} "go" 20 80 0
  !insertmacro ${ACTION} "java" 40 80 0
  !insertmacro ${ACTION} "kt" 60 80 0
  !insertmacro ${ACTION} "js" 80 80 0
  !insertmacro ${ACTION} "ts" 0 91 0
  !insertmacro ${ACTION} "html" 20 91 0
  !insertmacro ${ACTION} "css" 40 91 0
  !insertmacro ${ACTION} "scss" 60 91 0
  !insertmacro ${ACTION} "graphql" 80 91 0
  !insertmacro ${ACTION} "proto" 0 102 0
!macroend

!macro NabuDeclare EXT X Y CHECKED
  Var NabuBox_${EXT}
!macroend

!macro NabuCreateBox EXT X Y CHECKED
  ${NSD_CreateCheckbox} ${X}% ${Y}u 19% 10u ".${EXT}"
  Pop $NabuBox_${EXT}
  !if ${CHECKED} == 1
    ${NSD_Check} $NabuBox_${EXT}
  !endif
!macroend

!macro NabuUncheckBox EXT X Y CHECKED
  ${NSD_Uncheck} $NabuBox_${EXT}
!macroend

!macro NabuApplyBox EXT X Y CHECKED
  ${NSD_GetState} $NabuBox_${EXT} $0
  ${If} $0 = ${BST_CHECKED}
    !insertmacro NabuAssociate "${EXT}"
  ${Else}
    !insertmacro NabuRelease "${EXT}"
  ${EndIf}
!macroend

!macro NabuReleaseType EXT X Y CHECKED
  !insertmacro NabuRelease "${EXT}"
!macroend

!macro NabuAssociate EXT
  ; Lists the app under "Open with" and in the default apps of the Windows settings.
  WriteRegStr SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "${NABU_CLASS}" ""
  WriteRegStr SHCTX "${NABU_CAPABILITIES}\FileAssociations" ".${EXT}" "${NABU_CLASS}"
  ReadRegStr $1 SHCTX "Software\Classes\.${EXT}" ""
  ${If} $1 != "${NABU_CLASS}"
    WriteRegStr SHCTX "Software\Classes\.${EXT}" "${NABU_CLASS}.backup" "$1"
    WriteRegStr SHCTX "Software\Classes\.${EXT}" "" "${NABU_CLASS}"
  ${EndIf}
  ; Windows protects a program the user has picked before. Only the user can change that one.
  ReadRegStr $1 HKCU "${NABU_USER_CHOICE}\.${EXT}\UserChoice" "ProgId"
  ${If} $1 != ""
  ${AndIf} $1 != "${NABU_CLASS}"
    StrCpy $NabuProtected "$NabuProtected .${EXT}"
  ${EndIf}
!macroend

!macro NabuRelease EXT
  DeleteRegValue SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "${NABU_CLASS}"
  DeleteRegValue SHCTX "${NABU_CAPABILITIES}\FileAssociations" ".${EXT}"
  ReadRegStr $1 SHCTX "Software\Classes\.${EXT}" ""
  ${If} $1 == "${NABU_CLASS}"
    ReadRegStr $1 SHCTX "Software\Classes\.${EXT}" "${NABU_CLASS}.backup"
    ${If} $1 == ""
      DeleteRegValue SHCTX "Software\Classes\.${EXT}" ""
    ${Else}
      WriteRegStr SHCTX "Software\Classes\.${EXT}" "" "$1"
    ${EndIf}
  ${EndIf}
  DeleteRegValue SHCTX "Software\Classes\.${EXT}" "${NABU_CLASS}.backup"
!macroend

; Tells Windows to read the file types again.
!macro NabuNotifyShell
  System::Call "shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)"
!macroend

!macro NabuText VARIABLE GERMAN ENGLISH
  ${If} $LANGUAGE = 1031
    StrCpy ${VARIABLE} "${GERMAN}"
  ${Else}
    StrCpy ${VARIABLE} "${ENGLISH}"
  ${EndIf}
!macroend

; Tauri inserts this right before the last page, so the page stands between installing and finishing.
!macro NSIS_HOOK_PREFINISHPAGE
  Var NabuProtected
  !insertmacro NabuEachType NabuDeclare
  Page custom NabuTypesPage NabuTypesLeave

  Function NabuTypesPage
    ${If} $PassiveMode = 1
    ${OrIf} ${Silent}
      Abort
    ${EndIf}
    !insertmacro NabuText $0 "Dateitypen" "File types"
    !insertmacro NabuText $1 "Welche Dateien soll NabuEdit ${U+00F6}ffnen?" "Which files should NabuEdit open?"
    !insertmacro MUI_HEADER_TEXT "$0" "$1"
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    !insertmacro NabuText $0 \
      "Ein Doppelklick auf die ausgew${U+00E4}hlten Dateitypen ${U+00F6}ffnet NabuEdit. Alle anderen bleiben, wie sie sind. Beim Deinstallieren wird die Zuordnung wieder entfernt." \
      "A double click on the selected file types opens NabuEdit. All others stay as they are. Uninstalling removes the association again."
    ${NSD_CreateLabel} 0 0 100% 34u "$0"
    Pop $0
    !insertmacro NabuEachType NabuCreateBox
    !insertmacro NabuText $0 "Alle abw${U+00E4}hlen" "Clear all"
    ${NSD_CreateButton} 0 115u 80u 14u "$0"
    Pop $0
    ${NSD_OnClick} $0 NabuClearTypes
    nsDialogs::Show
  FunctionEnd

  Function NabuClearTypes
    Pop $0
    !insertmacro NabuEachType NabuUncheckBox
  FunctionEnd

  Function NabuTypesLeave
    StrCpy $NabuProtected ""
    WriteRegStr SHCTX "Software\Classes\${NABU_CLASS}" "" "NabuEdit"
    WriteRegStr SHCTX "Software\Classes\${NABU_CLASS}\DefaultIcon" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
    WriteRegStr SHCTX "Software\Classes\${NABU_CLASS}\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
    WriteRegStr SHCTX "${NABU_CAPABILITIES}" "ApplicationName" "NabuEdit"
    WriteRegStr SHCTX "${NABU_CAPABILITIES}" "ApplicationDescription" "NabuEdit"
    WriteRegStr SHCTX "Software\RegisteredApplications" "NabuEdit" "${NABU_CAPABILITIES}"
    !insertmacro NabuEachType NabuApplyBox
    !insertmacro NabuNotifyShell

    ${If} $NabuProtected != ""
      !insertmacro NabuText $0 \
        "F${U+00FC}r diese Dateitypen hast du schon ein Programm gew${U+00E4}hlt:$NabuProtected$\r$\n$\r$\nWindows l${U+00E4}sst die ${U+00C4}nderung nur in den Einstellungen zu. Jetzt ${U+00F6}ffnen?" \
        "You have already picked a program for these file types:$NabuProtected$\r$\n$\r$\nWindows only allows the change in its settings. Open them now?"
      MessageBox MB_YESNO|MB_ICONQUESTION "$0" IDNO +2
      ExecShell "open" "ms-settings:defaultapps?registeredAppUser=NabuEdit"
    ${EndIf}
  FunctionEnd
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; An update runs the old uninstaller first. The choice has to survive that.
  ${If} $UpdateMode <> 1
    !insertmacro NabuEachType NabuReleaseType
    DeleteRegKey SHCTX "Software\Classes\${NABU_CLASS}"
    DeleteRegValue SHCTX "Software\RegisteredApplications" "NabuEdit"
    DeleteRegKey SHCTX "Software\NabuEdit\Capabilities"
    DeleteRegKey /ifempty SHCTX "Software\NabuEdit"
    !insertmacro NabuNotifyShell
  ${EndIf}
!macroend
